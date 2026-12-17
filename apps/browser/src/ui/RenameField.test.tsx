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
