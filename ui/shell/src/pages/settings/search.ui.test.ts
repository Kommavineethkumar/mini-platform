// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { SettingsPage } from "./index";

let root: HTMLElement;
const navigate = vi.fn();
const field = () => root.querySelector<HTMLInputElement>('input[aria-label="Search settings"]')!;
async function type(text: string) {
  const el = field();
  el.value = text;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
}
const key = (k: string) => act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(SettingsPage, { params: { section: "general" }, navigate, toast: vi.fn() } as never), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("keeps navigation selected and navigable", () => {
  const rows = [...root.querySelectorAll<HTMLButtonElement>(".set-layout nav button.row")];
  expect(rows).toHaveLength(16);
  expect(rows.find((row) => row.textContent === "Mini Relay")).toBeDefined();
  expect(rows.find((row) => row.textContent === "General")?.getAttribute("aria-current")).toBe("page");
  act(() => rows.find((row) => row.textContent === "Notifications")!.click());
  expect(navigate).toHaveBeenCalledWith("settings", { section: "notifications" });
  expect(rows.find((row) => row.textContent === "Notifications")?.getAttribute("aria-current")).toBe("page");
});

it("filters sections as you type and opens one with the keyboard", async () => {
  expect(root.textContent).toContain("Notifications");
  await type("recovery");
  const f = field();
  expect(f.getAttribute("role")).toBe("combobox");
  expect(f.getAttribute("aria-expanded")).toBe("true");
  const opts = [...root.querySelectorAll<HTMLElement>('#set-hits [role="option"]')];
  expect(opts[0]!.textContent).toContain("Privacy and data");
  expect(opts[0]!.textContent).toContain("Recovery key");
  expect(f.getAttribute("aria-activedescendant")).toBe(opts[0]!.id);
  // The section list gives way to the results while searching.
  expect(root.querySelector("nav button.row")).toBeNull();
  expect(root.querySelector('[role="status"][aria-live="polite"]')!.textContent).toMatch(/sections? match/);
  key("Enter");
  expect(navigate).toHaveBeenCalledWith("settings", { section: "privacy" });
  expect(field().value).toBe("");
});

it("says when nothing matches and Escape clears", async () => {
  await type("qqqzzz");
  expect(root.textContent).toContain('No settings match "qqqzzz".');
  key("Escape");
  expect(field().value).toBe("");
  expect(root.querySelector("nav button.row")).not.toBeNull();
});

it("moves through results with the arrow keys", async () => {
  await type("key");
  const opts = () => [...root.querySelectorAll<HTMLElement>('#set-hits [role="option"]')];
  expect(opts().length).toBeGreaterThan(1);
  key("ArrowDown");
  expect(field().getAttribute("aria-activedescendant")).toBe(opts()[1]!.id);
  key("ArrowUp"); key("ArrowUp");
  expect(field().getAttribute("aria-activedescendant")).toBe(opts()[opts().length - 1]!.id);
});
