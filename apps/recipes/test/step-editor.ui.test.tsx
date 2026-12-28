// @vitest-environment happy-dom
// The steps of a recipe in the editor: filled in with plain fields instead of JSON, moved, copied and removed; and a recipe
// nobody touched is saved as it was.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { type MockInstance, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, type Recipe, validateRecipe } from "../src/core";
import { QUESTION } from "../src/question";
import { type ActionInfo, api } from "../src/ui/api";
import { Editor, type RecipeForm } from "../src/ui/Editor";

/** Every action of the apps in this repo, as the host lists them. */
const APPS = join(__dirname, "../..");
const ACTIONS: ActionInfo[] = readdirSync(APPS).flatMap((dir) => {
  let m: { id: string; name: string; actions?: ActionInfo[] };
  try { m = JSON.parse(readFileSync(join(APPS, dir, "manifest.json"), "utf8")); } catch { return []; }
  return (m.actions ?? []).map((a) => ({ ...a, appId: m.id, appName: m.name }));
});
const TEST: ActionInfo = {
  id: "fixture.do.v1", appId: "dev.fixture", appName: "Fixture", title: "Do it", sideEffect: "local",
  input: { type: "object", required: ["title", "count"], properties: {
    title: { type: "string" }, count: { type: "integer", minimum: 1 }, loud: { type: "boolean" }, size: { type: "string", enum: ["small", "large"] },
    tags: { type: "array", items: { type: "string" } }, options: { type: "object" },
  } },
};
/** The apps the tests below fill in steps of: a list of every app's actions takes seconds to draw and search in happy-dom. */
const FEW = [...ACTIONS.filter((a) => ["dev.mini.platform", "dev.mini.recipes", "dev.mini.notes", "dev.mini.browser"].includes(a.appId)), TEST];
const recipe = (steps: Recipe["steps"], o: Partial<Recipe> = {}): Recipe => ({
  id: "fixture", title: "Fixture", description: "", icon: "wand", category: "other", mode: "ask", prompt: "", apps: [],
  inputs: [{ name: "url", label: "Page address", type: "url", required: true }], actions: [...new Set(steps.map((s) => s.action))], steps, ...o,
});

let root: HTMLElement;
let save: MockInstance<typeof api.save>;
beforeEach(() => {
  vi.spyOn(mini, "ui", "get").mockReturnValue({ toast() {} } as never);
  save = vi.spyOn(api, "save").mockImplementation(async (r) => r);
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  vi.restoreAllMocks();
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const open = async (r?: Recipe, draft?: RecipeForm, actions = FEW) => { await act(() => render(<Editor recipe={r} draft={draft} actions={actions} onClose={() => {}} onSaved={() => {}} />, root)); await settle(); };
const all = <T extends HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const card = (n: number) => { const c = all("[data-step]")[n - 1]; if (!c) throw new Error(`no step ${n}`); return c; };
const field = <T extends HTMLElement = HTMLTextAreaElement>(n: number, label: string): T => {
  const id = [...card(n).querySelectorAll("label")].find((l) => l.textContent === label)?.htmlFor;
  const el = id ? document.getElementById(id) : card(n).querySelector(`[aria-label="${label}"]`);
  if (!el) throw new Error(`no field ${label} in step ${n}`);
  return el as T;
};
const text = (n: number) => field(n, "Input (JSON, templates allowed)").value;
const type = async (el: HTMLTextAreaElement, value: string) => { await act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const pick = async (el: HTMLSelectElement, label: string) => {
  const o = [...el.options].find((x) => x.textContent === label);
  if (!o) throw new Error(`no choice ${label} among ${[...el.options].map((x) => x.textContent)}`);
  await act(() => { el.value = o.value; el.dispatchEvent(new Event("change", { bubbles: true })); });
};
const press = async (label: string) => {
  const b = all<HTMLButtonElement>("button").find((x) => x.getAttribute("aria-label") === label || x.textContent?.trim() === label);
  if (!b) throw new Error(`no button ${label}`);
  await act(() => { b.focus(); b.click(); });
  await settle();
};
const openStep = (n: number) => act(() => { const h = card(n).querySelector<HTMLElement>(".rc-step-h"); if (h?.getAttribute("aria-expanded") === "false") h.click(); });
const saved = () => save.mock.calls[0]?.[0];

describe("a recipe left as it was", () => {
  it.each(BUILTIN.map((r) => [r.title, r] as const))("saves the same steps: %s", async (_, r) => {
    await open(r, undefined, ACTIONS);
    await press("Save");
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(JSON.stringify(saved()?.steps)).toBe(JSON.stringify(validateRecipe(r).steps));
    expect(saved()?.prompt).toBe(r.prompt);
  });
  it("does so for values no field can show, unknown ones and an action that is not installed", async () => {
    const r = recipe([
      { action: "fixture.do.v1", input: { zeta: { deep: ["{{ url }}"] }, title: 5, options: { a: null }, tags: ["a", 2], count: 0, loud: "yes", size: "huge" } },
      { action: "gone.away.v1", input: { b: [1], a: "{{inputs.url}}" }, label: "Old one" },
    ]);
    await open(r);
    expect(card(1).textContent).toContain("Also given, kept as it is: Zeta, Title, Options, Tags.");
    expect(card(2).textContent).toContain("This action is not installed here");
    expect(field(2, "Input (JSON, templates allowed)").closest("details")?.open).toBe(true);
    await press("Save");
    expect(JSON.stringify(saved()?.steps)).toBe(JSON.stringify(r.steps));
  });
  it("opens a draft kept before there were fields, with text that can't be read, and loses none of it", async () => {
    const draft = { title: "Old draft", description: "", icon: "wand", category: "other", mode: "ask", prompt: "", picked: ["fixture.do.v1"], inputs: [], steps: [{ action: "fixture.do.v1", label: "", input: '{ "title": "a", ' }] } as RecipeForm;
    await open(undefined, draft);
    expect(text(1)).toBe('{ "title": "a", ');
    expect(field(1, "Input (JSON, templates allowed)").closest("details")?.open).toBe(true);
    expect(card(1).querySelector("fieldset")?.disabled).toBe(true);
    await type(field(1, "Input (JSON, templates allowed)"), '{ "title": "a", "count": 1 }');
    expect(card(1).querySelector("fieldset")?.disabled).toBe(false);
    expect(field(1, "Title (required)").value).toBe("a");
  });
});

describe("filling in a step", () => {
  it("shows a built-in recipe in words, and an edit of the words keeps the templates", async () => {
    const standup = BUILTIN.find((r) => r.id === "daily-standup") as Recipe;
    await open(standup);
    expect(field<HTMLSelectElement>(1, "Which day").selectedOptions[0]?.textContent).toBe("Use “Activity from”");
    const note = field(3, "Text (required)");
    expect(note.value).toBe("Standup, [Today’s date in words]\n\n[Result of step 2: Put it together]");
    note.focus();
    await type(note, note.value.replace("Standup,", "Morning,"));
    await press("Save");
    expect(saved()?.steps[2]?.input).toEqual({ text: String(standup.steps[2]?.input?.text).replace("Standup,", "Morning,") });
  });

  it("takes every kind of value, shows it in the text, and reads a change made there", async () => {
    await open(recipe([{ action: "fixture.do.v1", input: {} }]));
    await type(field(1, "Title (required)"), "Hello");
    await type(field(1, "Count (required)"), "3");
    await pick(field<HTMLSelectElement>(1, "Loud"), "No");
    await pick(field<HTMLSelectElement>(1, "Size"), "Large");
    await press("Add a text to Tags");
    const tag = all<HTMLTextAreaElement>('textarea[aria-label="Tags, text 1"]')[0];
    expect(document.activeElement).toBe(tag);
    expect(JSON.parse(text(1))).not.toHaveProperty("tags");
    if (tag) await type(tag, "work");
    expect(JSON.parse(text(1))).toEqual({ title: "Hello", count: 3, loud: false, size: "large", tags: ["work"] });
    await type(field(1, "Input (JSON, templates allowed)"), '{"title":"Bye","count":4,"options":{"a":1}}');
    expect([field(1, "Title (required)").value, field(1, "Count (required)").value]).toEqual(["Bye", "4"]);
    await type(field(1, "Title (required)"), "Bye now");
    await press("Save");
    expect(saved()?.steps[0]?.input).toEqual({ title: "Bye now", count: 4, options: { a: 1 } });
  });

  it("puts in an input, today's date or an earlier result from the Insert menu", async () => {
    await open(recipe([{ action: "recipes.activity.v1", input: {}, label: "Collect activity" }, { action: "fixture.do.v1", input: { title: "On ", count: 1 } }]));
    await press("Insert into Title");
    const rows = all('[role="menu"] [role="menuitem"]').map((x) => x.textContent);
    expect(rows).toEqual(["Page address", "Result of step 1: Collect activity", "Today’s date", "More…"]);
    await press("Today’s date");
    expect(field(2, "Title (required)").value).toBe("On [Today’s date]");
    expect(document.activeElement).toBe(field(2, "Title (required)"));
    await press("Insert into Title");
    await press("Result of step 1: Collect activity");
    await press("Save");
    expect(saved()?.steps[1]?.input).toEqual({ title: "On {{today}}{{steps.0.output.text}}", count: 1 });
  });

  it("stops a save at the field that is wrong and says it in words", async () => {
    await open(recipe([{ action: "fixture.do.v1", input: { title: "a", count: 1 }, label: "Say hello" }]));
    await type(field(1, "Count (required)"), "lots");
    await press("Save");
    expect(all('[role="alert"]').at(-1)?.textContent).toBe("Step 1, Say hello: “Count” must be a number.");
    expect(document.activeElement).toBe(field(1, "Count (required)"));
    await type(field(1, "Count (required)"), "");
    await press("Save");
    expect(all('[role="alert"]').at(-1)?.textContent).toBe("Step 1, Say hello: fill in “Count”.");
    expect(save).not.toHaveBeenCalled();
  });

  it("reads what is wrong with a list of choices together with the field", async () => {
    const PICK: ActionInfo = { ...TEST, id: "fixture.pick.v1", title: "Pick it", input: { type: "object", required: ["title", "size"], properties: { title: { type: "string" }, size: { type: "string", enum: ["small", "large"] } } } };
    await open(recipe([{ action: PICK.id, input: { title: "a" } }]), undefined, [PICK]);
    await type(field(1, "Title (required)"), "b");
    await press("Save");
    const size = field<HTMLSelectElement>(1, "Size (required)");
    expect(size.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(size.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/\S/);
    expect(document.getElementById(size.getAttribute("aria-describedby") ?? "")?.querySelector(".rc-err")).not.toBeNull();
    await pick(size, "Large");
    expect(size.getAttribute("aria-invalid")).toBeNull();
    expect(document.querySelector("[data-step] .rc-err")).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it("reads that a question has no list to choose from together with that choice", async () => {
    await open(recipe([{ action: QUESTION, input: { question: "Which one?", kind: "list" } }]));
    await type(field(1, "What to ask you (required)"), "Which note?");
    await press("Save");
    const from = field<HTMLSelectElement>(1, "Choose from");
    expect(from.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(from.getAttribute("aria-describedby") ?? "")?.querySelector(".rc-err")?.textContent).toMatch(/\S/);
    expect(save).not.toHaveBeenCalled();
  });

  it("reads what is wrong with a list of texts together with the list", async () => {
    const TAG: ActionInfo = { ...TEST, id: "fixture.tag.v1", title: "Tag it", input: { type: "object", required: ["title", "tags"], properties: { title: { type: "string" }, tags: { type: "array", items: { type: "string" }, minItems: 1 } } } };
    await open(recipe([{ action: TAG.id, input: { title: "a" } }]), undefined, [TAG]);
    await type(field(1, "Title (required)"), "b");
    await press("Save");
    const list = card(1).querySelector<HTMLElement>('[data-field="tags"] fieldset');
    const said = document.getElementById(list?.getAttribute("aria-describedby") ?? "");
    expect(said?.matches(".rc-err")).toBe(true);
    expect(said?.textContent).toMatch(/Tags/);
    expect(list?.contains(document.activeElement)).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("goes to a step just added, and asks for what it needs", async () => {
    await open(recipe([{ action: "fixture.do.v1", input: { title: "a", count: 1 } }]));
    await press("Another step…");
    await press("Show everything the apps can do");
    await act(() => { all<HTMLButtonElement>(".pk-row").find((r) => r.textContent?.startsWith("Do it"))?.click(); });
    await settle();
    expect(document.activeElement).toBe(field(2, "Step 2"));
    await press("Save");
    expect(all('[role="alert"]').at(-1)?.textContent).toBe("Step 2, Do it: fill in “Title”.");
    expect(document.activeElement).toBe(field(2, "Title (required)"));
  });

  it("brings back what an action was given when it is picked again", async () => {
    await open(recipe([{ action: "fixture.do.v1", input: { title: "a", count: 1 } }], { actions: ["fixture.do.v1", "notes.create.v1"] }));
    await pick(field<HTMLSelectElement>(1, "Step 1"), "Write a new note");
    expect(JSON.parse(text(1))).toEqual({});
    await pick(field<HTMLSelectElement>(1, "Step 1"), "Do it");
    expect(JSON.parse(text(1))).toEqual({ title: "a", count: 1 });
  });
});

describe("the order of steps", () => {
  const two = recipe([{ action: "recipes.activity.v1", input: {}, label: "Collect" }, { action: "fixture.do.v1", input: { title: "{{steps.0.output.text}}", count: 1 }, label: "Say" }], { prompt: "Look at {{steps.0.output.text}}" });
  const status = () => all('[role="status"]').map((x) => x.textContent).join(" ");

  it("moves a step with its fields, keeps the focus on it, and warns of a result used too early", async () => {
    await open(two);
    await press("Move step 2 up");
    expect(all("[data-step]").map((c) => c.getAttribute("aria-label"))).toEqual(["Step 1: Say", "Step 2: Collect"]);
    expect(field(1, "Title (required)").value).toBe("[Result of step 2: Collect]");
    expect(card(1).textContent).toContain("“Title” uses the result of step 2, which runs after it. Nothing would be put in there.");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Move step 1 down"); // up is off at the top
    expect(status()).toContain("Step 2 is now step 1. Step 1 uses a result it can’t have.");
    await press("Move step 1 down");
    expect(card(2).textContent).not.toContain("Nothing would be put in there");
    await press("Save");
    expect(JSON.stringify(saved()?.steps)).toBe(JSON.stringify(two.steps));
    expect(saved()?.prompt).toBe(two.prompt);
  });

  it("duplicates a step after itself, and says what lost its step when one is removed", async () => {
    await open(two);
    await openStep(1);
    await press("Duplicate step 1");
    expect(all("[data-step]")).toHaveLength(3);
    expect(card(2).contains(document.activeElement)).toBe(true);
    expect(field(3, "Title (required)").value).toBe("[Result of step 1: Collect]");
    await openStep(1);
    await press("Remove step 1");
    expect(card(2).textContent).toContain("“Title” uses the result of a step that was removed.");
    expect(document.body.textContent).toContain("The text for the agent uses the result of a step that was removed.");
    expect(card(1).contains(document.activeElement)).toBe(true);
    expect(status()).toContain("Step 1 is removed.");
  });
});
