// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { Editor } from "../src/ui/Editor";
import { api } from "../src/ui/api";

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
  const title = "Summarise this page into a note", description = "One line on what it does", prompt = "Read {{url}} and save a short summary as a note.";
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
