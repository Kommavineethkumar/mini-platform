// @vitest-environment happy-dom
// The recipe editor's "More options" opens by itself when it holds something the recipe already uses or a save error
// points into it, and its icon and action choices read plain names (ids stay in tooltips and values).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { Recipe } from "../src/core";
import { type ActionInfo, api } from "../src/ui/api";
import { Editor } from "../src/ui/Editor";

const BASE: Recipe = {
  id: "fixture", title: "Fixture", description: "", icon: "wand", category: "other", inputs: [], prompt: "Say hello.",
  steps: [], apps: [], actions: [], mode: "ask",
};
const ACTIONS: ActionInfo[] = [
  { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Create note", sideEffect: "local" },
  { id: "mail.send.v1", appId: "dev.mini.mail", appName: "Mail", title: "Send mail", sideEffect: "external" },
];

let root: HTMLElement;
beforeEach(() => {
  vi.spyOn(mini, "ui", "get").mockReturnValue({ toast() {} } as never);
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  vi.restoreAllMocks();
});

const show = async (recipe?: Recipe) => {
  await act(() => render(<Editor recipe={recipe} actions={ACTIONS} onClose={() => {}} onSaved={() => {}} />, root));
  const more = [...document.querySelectorAll<HTMLDetailsElement>("details.rc-more")].find((d) => d.querySelector("summary")?.textContent?.startsWith("More options"));
  if (!more) throw new Error("Missing More options");
  return more;
};
const labelled = (text: string) => [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(text));

it("stays closed for a plain new recipe", async () => {
  const more = await show();
  expect(more.open).toBe(false);
});

it("puts an answer into the agent's text from a menu, by its own name, once there is something to put in", async () => {
  await show();
  expect(document.querySelector('[aria-label="Recipe editor"]')?.textContent).not.toContain("{{");
  await act(() => render(null, root));
  await show({ ...BASE, inputs: [{ name: "where", label: "Where are you going?", type: "text" }] });
  const press = async (label: string) => { await act(async () => { [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => b.textContent === label)?.click(); await new Promise((r) => setTimeout(r, 5)); }); };
  await press("Insert");
  await press("Where are you going?");
  // By its name, as in a step's fields; what is kept is the template.
  expect([...document.querySelectorAll("textarea")].find((x) => x.value.includes("Say hello."))?.value).toBe("Say hello.[Where are you going?]");
  expect(document.querySelector(".rc-tok-back mark")?.textContent).toBe("[Where are you going?]");
});

it("opens for a recipe with a category other than the default, or a picked icon", async () => {
  expect((await show({ ...BASE, category: "team" })).open).toBe(true);
  await act(() => render(null, root));
  expect((await show({ ...BASE, icon: "term" })).open).toBe(true);
});

it("goes to a step's text that can't be read when Save fails on it, and says which step in words", async () => {
  const save = vi.spyOn(api, "save");
  const more = await show({ ...BASE, actions: ["notes.create.v1"], steps: [{ action: "notes.create.v1", input: {} }] });
  expect(more.open).toBe(false); // the steps are in sight without it
  const label = labelled("Input (JSON");
  const json = label && document.getElementById(label.htmlFor) as HTMLTextAreaElement | null;
  if (!json) throw new Error("Missing the step input");
  await act(() => { json.value = "{ not json"; json.dispatchEvent(new Event("input", { bubbles: true })); });
  const commit = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save");
  await act(async () => { commit?.click(); await new Promise((r) => setTimeout(r, 5)); });
  expect([...document.querySelectorAll('[role="alert"]')].at(-1)?.textContent).toBe("Step 1, Write a new note: the text under Technical details can’t be read. Check its quotes, commas and brackets.");
  expect(document.activeElement === json && !json.closest("details:not([open])")).toBe(true);
  expect(save).not.toHaveBeenCalled();
});

it("names icons, actions and steps in words, keeping the ids in tooltips and values", async () => {
  await show({ ...BASE, actions: ["notes.create.v1", "files.*", "old.thing.v1"], steps: [{ action: "notes.create.v1", input: {} }] });
  const icons = document.querySelector('[role="radiogroup"][aria-label="Icon"]');
  expect(icons?.querySelector('button[aria-label="Terminal"]')?.getAttribute("aria-checked")).toBe("false");
  expect(icons?.querySelectorAll('button[aria-checked="true"]').length).toBeLessThanOrEqual(1);
  expect(icons?.querySelector('button[aria-label="Icon term"]')).toBeNull();

  const create = labelled("Create note");
  expect(create?.textContent).toContain("Changes things");
  expect(create?.textContent).not.toContain("notes.create.v1");
  expect(create?.closest('[title="notes.create.v1"]')).toBeTruthy();
  expect(labelled("Send mail")?.textContent).toContain("Sends data out");

  expect(labelled("All Files actions")?.textContent).toContain("Not installed");
  expect(labelled("old.thing.v1")?.textContent).toContain("Not installed");

  const select = document.querySelector<HTMLSelectElement>('select[aria-label="Step 1"]');
  const option = [...(select?.options ?? [])].find((o) => o.value === "notes.create.v1");
  expect(option?.textContent).toBe("Write a new note");
});
