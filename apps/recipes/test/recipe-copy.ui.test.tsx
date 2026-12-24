// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { Editor } from "../src/ui/Editor";
import { api } from "../src/ui/api";
import type { Recipe } from "../src/core";

it("saves the current recipe title, description and prompt before repaint", async () => {
  const saved = vi.fn();
  const save = vi.spyOn(api, "save").mockImplementation(async recipe => recipe);
  vi.spyOn(mini, "ui", "get").mockReturnValue({ toast() {} } as never);
  const root = document.body.appendChild(document.createElement("div"));
  const field = (placeholder: string) => {
    const input = [...root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].find(el => el.placeholder === placeholder);
    if (!input) throw new Error(`Missing recipe field: ${placeholder}`);
    return input;
  };
  const type = (placeholder: string, value: string) => {
    const input = field(placeholder);
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const title = "My finished to-dos, every Friday", description = "One line on what it does (optional)", prompt = "Read the page that is open and save a short summary as a note.";
  try {
    await act(() => render(<Editor actions={[]} onClose={() => {}} onSaved={saved} />, root));
    await act(() => { type(title, "Earlier fixture"); type(description, "Earlier description"); type(prompt, "Earlier prompt"); });
    const commit = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Save");
    if (!commit) throw new Error("Missing Recipe Save");
    await act(async () => {
      type(title, "Reviewed fixture");
      type(description, "Latest description");
      type(prompt, "Latest fixture prompt");
      commit.click();
      commit.click();
    });
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      title: "Reviewed fixture", description: "Latest description", prompt: "Latest fixture prompt",
    }));
    expect(saved).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => render(null, root));
    root.remove();
    vi.restoreAllMocks();
  }
});

it("removes only the selected Recipe input and step on rapid repeated clicks", async () => {
  const action = "fixture.read.v1";
  const recipe: Recipe = {
    id: "fixture", title: "Fixture", description: "", icon: "wand", category: "other", mode: "ask",
    inputs: ["alpha", "beta", "gamma"].map(name => ({ name, label: name, type: "text", required: false })),
    actions: [action], apps: [], prompt: "",
    steps: ["First", "Second", "Third"].map(label => ({ action, label, input: {} })),
  };
  const save = vi.spyOn(api, "save").mockImplementation(async value => value);
  vi.spyOn(mini, "ui", "get").mockReturnValue({ toast() {} } as never);
  const root = document.body.appendChild(document.createElement("div"));
  const remove = (label: string) => {
    const button = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    if (!button) throw new Error(`Missing recipe removal control: ${label}`);
    return button;
  };
  try {
    await act(() => render(<Editor recipe={recipe} actions={[]} onClose={() => {}} onSaved={() => {}} />, root));
    await act(() => root.querySelectorAll<HTMLButtonElement>(".rc-step-h")[1]?.click());
    await act(() => {
      const input = remove("Remove the question “alpha”");
      const step = remove("Remove step 2");
      input.click(); input.click(); step.click(); step.click();
    });
    const commit = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Save");
    if (!commit) throw new Error("Missing Recipe Save");
    await act(async () => commit.click());
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      inputs: recipe.inputs.slice(1),
      steps: [recipe.steps[0], recipe.steps[2]],
    }));
  } finally {
    await act(() => render(null, root));
    root.remove();
    vi.restoreAllMocks();
  }
});

it("adds inputs with distinct default names after an input is removed", async () => {
  const recipe: Recipe = {
    id: "fixture", title: "Fixture", description: "", icon: "wand", category: "other", mode: "ask",
    inputs: ["input1", "input2", "input3"].map(name => ({ name, label: name, type: "text", required: false })),
    actions: [], apps: [], prompt: "Keep {{input3}}", steps: [],
  };
  const save = vi.spyOn(api, "save").mockImplementation(async value => value);
  vi.spyOn(mini, "ui", "get").mockReturnValue({ toast() {} } as never);
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(<Editor recipe={recipe} actions={[]} onClose={() => {}} onSaved={() => {}} />, root));
    const button = (label: string) => [...root.querySelectorAll("button")].find(control =>
      control.textContent?.trim() === label || control.getAttribute("aria-label") === label);
    await act(() => { button("Remove the question “input2”")?.click(); button("Add a question")?.click(); button("Add a question")?.click(); });
    await act(async () => { button("Save")?.click(); });
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("Write what the new question should ask you, or remove it.");
    const asks = [...root.querySelectorAll<HTMLInputElement>("[data-ask]")].map((row) => row.querySelector("input") as HTMLInputElement);
    await act(() => { asks.forEach((el, i) => { el.value = i > 1 ? `日付 ${"ab"[i - 2]}` : el.value; if (i > 1) el.dispatchEvent(new Event("input", { bubbles: true })); }); });
    await act(async () => { button("Save")?.click(); });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].inputs.map(input => input.name)).toEqual(["input1", "input3", "a", "b"]);
    expect(save.mock.calls[0]?.[0].prompt).toBe("Keep {{input3}}");
  } finally {
    await act(() => render(null, root));
    root.remove();
    vi.restoreAllMocks();
  }
});
