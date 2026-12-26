import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { RenameField } from "./RenameField";

let root: HTMLElement;
afterEach(() => { render(null, root); root.remove(); });

it("shows a quiet Enter / Esc hint while editing and names the keys on the field", async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  const opener = document.createElement("button");
  await act(async () => { render(h(RenameField, { value: "Docs", label: "New name for folder Docs", opener, onSave: vi.fn(async () => undefined), onCancel: vi.fn() }), root); });
  expect(root.querySelector(".rnf-hint")?.textContent).toBe("Enter saves · Esc cancels");
  expect(root.querySelector("input")?.getAttribute("aria-keyshortcuts")).toBe("Enter Escape");
});

it("says why a folder's name was not taken with the field, not only once", async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(RenameField, { value: "Docs", label: "New name for folder Docs", opener: document.createElement("button"), onSave: async () => "duplicate-folder" as const, onCancel: vi.fn() }), root); });
  const field = root.querySelector("input") as HTMLInputElement;
  expect(field.getAttribute("aria-describedby")).toBeNull();
  await act(async () => { field.value = "Work"; field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent).toBe("A folder with that name already exists.");
});
