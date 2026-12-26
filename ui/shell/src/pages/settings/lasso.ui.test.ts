// @vitest-environment happy-dom
// Settings › Lasso: the switch and answer choice, the list with its order controls in each row's More menu, and delete/remove.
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
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((m) => m.textContent?.trim());
const pick = (row: string, item: string) => {
  click(`More for ${row}`);
  act(() => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.trim() === item)?.click(); });
};
const last = () => (save.mock.calls.at(-1) as unknown as [{ actions: { id: string; label: string }[]; enabled: boolean }])[0];

it("shows one row per shortcut, built-ins marked, each with its switch and one More", () => {
  expect([...root.querySelectorAll("button")].filter((b) => b.getAttribute("aria-label")?.startsWith("More for ")).length).toBe(lassoPrefs.value.actions.length);
  expect(root.textContent).toContain("Built-in");
  const first = lassoPrefs.value.actions[0] as { label: string };
  const row = btn(`More for ${first.label}`)?.closest(".set-row");
  expect(row?.querySelectorAll("button").length).toBe(2);
});

it("moves a shortcut down and cannot move the first one up", () => {
  const first = lassoPrefs.value.actions[0] as { id: string; label: string };
  click(`More for ${first.label}`);
  // Edit and order first, the destructive row last after a separator; the first row has no Move up.
  expect(menuItems()).toEqual(["Edit", "Move down", "Remove"]);
  expect(document.querySelector('[role="separator"]')).not.toBeNull();
  act(() => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.trim() === "Move down")?.click(); });
  expect(last().actions[1]?.id).toBe(first.id);
});

it("asks before removing a built-in, then saves without it", () => {
  const first = lassoPrefs.value.actions[0] as { id: string; label: string };
  pick(first.label, "Remove");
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

it("starts on the whole stand-in name, and asks before what was typed goes with Escape", async () => {
  click("Add shortcut");
  const name = document.querySelector<HTMLInputElement>('[role="dialog"] input') as HTMLInputElement;
  expect([name.value, name.selectionStart, name.selectionEnd]).toEqual(["New shortcut", 0, "New shortcut".length]);
  const escape = () => act(() => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  act(() => { name.value = "Shorten"; name.dispatchEvent(new Event("input", { bubbles: true })); });
  escape();
  expect(document.body.textContent).toContain("Leave without saving?");
  click("Keep editing");
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toBe("Shorten");
  click("Cancel"); // meant, so it asks nothing
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  click("Add shortcut");
  escape(); // nothing typed, nothing asked
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("lists Add to People like the other built-ins: what it does in plain words, and a switch of its own", () => {
  const row = btn("More for Add to People")?.closest(".set-row");
  expect(row?.textContent).toContain("Built-in");
  expect(row?.textContent).toContain("Shows when the text has an email address or a phone number, and People is on.");
  click("Add to People enabled");
  expect((last().actions.find((a) => a.id === "add-person") as { enabled?: boolean } | undefined)?.enabled).toBe(false);
});
