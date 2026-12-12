// @vitest-environment happy-dom
// Settings › Lasso: the switch and answer choice, the list with its order controls, and delete/remove.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const save = vi.fn(async (_p: unknown) => {});
vi.mock("../../state/lasso", async () => {
  const { signal } = await import("@preact/signals");
  const { DEFAULT_PREFS } = await import("../../state/lassoActions");
  return { lassoPrefs: signal(structuredClone(DEFAULT_PREFS)), saveLassoPrefs: (p: unknown) => save(p) };
});
import { lassoPrefs } from "../../state/lasso";
import { LassoSettings } from "./Lasso";

let root: HTMLElement;
beforeEach(() => { save.mockClear(); root = document.createElement("div"); document.body.appendChild(root); act(() => render(h(LassoSettings, {} as never), root)); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

const btn = (label: string) => [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent === label) as HTMLButtonElement | undefined;
const click = (label: string) => act(() => { btn(label)?.click(); });
const last = () => (save.mock.calls.at(-1) as unknown as [{ actions: { id: string; label: string }[]; enabled: boolean }])[0];

it("shows one row per shortcut, built-ins marked", () => {
  expect([...root.querySelectorAll("button")].filter((b) => b.getAttribute("aria-label")?.startsWith("Edit ")).length).toBe(lassoPrefs.value.actions.length);
  expect(root.textContent).toContain("Built-in");
});

it("moves a shortcut down and cannot move the first one up", () => {
  const first = lassoPrefs.value.actions[0] as { id: string; label: string };
  expect(btn(`Move ${first.label} up`)?.disabled).toBe(true);
  click(`Move ${first.label} down`);
  expect(last().actions[1]?.id).toBe(first.id);
});

it("asks before removing a built-in, then saves without it", () => {
  const first = lassoPrefs.value.actions[0] as { id: string; label: string };
  click(`Remove ${first.label}`);
  expect(save).not.toHaveBeenCalled();
  click("Remove shortcut");
  expect(last().actions.some((a) => a.id === first.id)).toBe(false);
});

it("opens the editor on Add shortcut and keeps Save enabled for the starting shortcut", () => {
  click("Add shortcut");
  expect(document.querySelector("[role=dialog]")).not.toBeNull();
  expect((btn("Save"))?.disabled).toBe(false);
  click("Save");
  expect(last().actions.length).toBe(lassoPrefs.value.actions.length + 1);
});
