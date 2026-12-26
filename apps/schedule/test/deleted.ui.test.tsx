// @vitest-environment happy-dom
// Recently deleted, on screen: what was deleted here can be put back, or removed for good after a question.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, lab, me, need, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const card = (id: string) => root.querySelector<HTMLElement>(`button[data-event="${id}"]`);
const bar = () => need(root.querySelector<HTMLElement>(".bar"), "the bar");
const deletedRow = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "Recently deleted…");

beforeEach(() => {
  setUp(on(7, 8));
  lab.shared.rows = [row("plan", { title: "Planning", start: on(6, 10), end: on(6, 11), host: me })];
});
afterEach(tearDown);

it("offers nothing before something is deleted, then puts it back as it was or removes it for good", async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(card("plan")).toBeTruthy());
  const was = lab.shared.get("plan")?.value;
  await press("More", bar());
  expect(deletedRow()).toBeUndefined();
  await press("More", bar());
  const remove = async () => {
    await click(card("plan"), "Planning");
    const dialog = need(document.querySelector<HTMLElement>(".mini-dialog"), "the dialog");
    await press("Delete", dialog); await press("Delete", dialog);
    await vi.waitFor(() => expect(card("plan")).toBeNull());
    await press("More", bar()); await click(deletedRow(), "Recently deleted…");
  };
  await remove();
  expect(document.querySelector(".del-window")?.textContent).toContain("Planning");
  await click(document.querySelector<HTMLElement>(".del-window [aria-label^='Put back Planning']"), "Put back");
  await vi.waitFor(() => expect(lab.shared.get("plan")?.value).toEqual(was));
  await vi.waitFor(() => expect(document.querySelector(".del-window")?.textContent).toContain("Nothing was deleted lately"));
  await press("Close");
  await vi.waitFor(() => expect(card("plan")).toBeTruthy());
  await remove();
  await click(document.querySelector<HTMLElement>('[aria-label="Remove Planning for good…"]'), "Remove…");
  expect(document.querySelector(".del-window")?.textContent).toContain("Remove for good?");
  await click(document.querySelector<HTMLElement>('[aria-label="Remove Planning for good"]'), "Remove");
  await vi.waitFor(() => expect(document.querySelectorAll(".del-row")).toHaveLength(0));
  expect(button("Undo")).toBeFalsy();
  expect([...lab.kv.entries()].filter(([k]) => k.startsWith("schedule.deleted.v1")).map(([, v]) => v)).toEqual([{ v: 1, deleted: [] }]);
});
