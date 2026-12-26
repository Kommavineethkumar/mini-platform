// @vitest-environment happy-dom
// The same lab picked twice in the command bar: Settings goes to its switch both times.
import { expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { SettingsPage } from "./index";
import { labPlaceOf, labById } from "../../state/labs";
import { labGroupId, labRowId } from "./labsGroups";

const wait = () => act(async () => { await new Promise((done) => setTimeout(done, 60)); });

it("opens the switch's group again when the same switch is asked for again, and leaves it alone when nothing was", async () => {
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  localStorage.setItem("mini.labs.view", "list");
  const root = document.body.appendChild(document.createElement("div"));
  const draw = async (rowAt: number) => {
    act(() => render(h(SettingsPage, { params: { section: "labs", row: labRowId("paper"), rowAt }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() } as never), root));
    for (let i = 0; i < 20 && !root.querySelector("details.lab-group"); i++) await wait();
    await wait();
  };
  const lab = labById("paper");
  if (!lab) throw new Error("no such lab");
  const group = () => root.querySelector<HTMLDetailsElement>(`[data-setting="${labGroupId(labPlaceOf(lab) ?? "")}"]`);
  const close = () => act(() => { const d = group(); if (d) { d.open = false; d.dispatchEvent(new Event("toggle")); } });
  await draw(1);
  expect(group()?.open).toBe(true);
  close();
  await draw(1);
  expect(group()?.open).toBe(false);
  await draw(2);
  expect(group()?.open).toBe(true);
  // A narrow Settings on its list: the same pick, asked for again, brings the page back.
  const shown = () => root.querySelector("[data-drill]")?.getAttribute("data-drill");
  act(() => root.querySelector<HTMLButtonElement>('[aria-label="Back to Settings"]')?.click());
  expect(shown()).toBe("list");
  await draw(3);
  expect(shown()).toBe("page");
  act(() => render(null, root));
  root.remove();
  vi.restoreAllMocks();
});
