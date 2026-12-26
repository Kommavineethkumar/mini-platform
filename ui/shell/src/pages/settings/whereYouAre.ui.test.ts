// @vitest-environment happy-dom
// Settings › General › Where you are, rendered: what each choice says, what is saved, and that the usual is never saved as a choice.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { region } from "../../state/region";
import { WhereYouAre } from "./WhereYouAre";

const real = { DateTimeFormat: Intl.DateTimeFormat, NumberFormat: Intl.NumberFormat };
let root: HTMLDivElement;
const save = vi.fn(async (): Promise<unknown> => true);
const mount = () => act(() => { render(h(WhereYouAre, { save, busy: false }), root); });
const row = (id: string) => root.querySelector<HTMLElement>(`[data-setting="${id}"]`);
const pick = (id: string, value: string) => act(async () => { const l = row(id)!.querySelector("select")!; l.value = value; l.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((r) => setTimeout(r, 5)); });
beforeEach(() => { root = document.createElement("div"); document.body.append(root); save.mockClear(); });
afterEach(() => { render(null, root); root.remove(); region.value = null; localStorage.clear(); Object.assign(Intl, real); delete (globalThis as { miniHome?: unknown }).miniHome; });

it("shows how a country writes, and saves the country alone while its clock and week are the usual", async () => {
  region.value = { country: "IN" };
  await mount();
  expect(row("region")!.textContent).toContain("Dates like 5 Mar 2026, numbers like 12,34,567.5. New lists begin in Indian rupees.");
  expect(row("region-clock")!.textContent).toContain("Usual there (12-hour)");
  expect(row("region-week")!.textContent).toContain("Usual there (Sunday)");
  await pick("region", "DE");
  expect(save).toHaveBeenLastCalledWith("general.region", { country: "DE" });
  expect(row("region")!.textContent).toContain("numbers like 1.234.567,5. New lists begin in euros.");
  await pick("region-week", "7");
  expect(save).toHaveBeenLastCalledWith("general.region", { country: "DE", week: 7 });
  await pick("region-week", "");
  expect(save).toHaveBeenLastCalledWith("general.region", { country: "DE" });
  expect(root.textContent).toContain("Reload Mini");
});
it("asks for a country where none is known, and changes nothing when saving failed", async () => {
  await mount();
  expect(row("region")!.querySelector("select")!.value).toBe("");
  expect([row("region-clock"), row("region-week")]).toEqual([null, null]);
  save.mockResolvedValueOnce(undefined);
  await pick("region", "JP");
  expect([region.value, root.textContent!.includes("Reload Mini")]).toEqual([null, false]);
});
