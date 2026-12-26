// @vitest-environment happy-dom
// "Copy a week's plan" from the More menu, and the Agenda that opens at today, in the whole app.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { click, lab, me, need, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

const on = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
const ada = { id: "u9", name: "Ada" };
const text = () => document.querySelector<HTMLTextAreaElement>("textarea.share-text")?.value ?? null;
const tick = async (label: string) => { const l = [...document.querySelectorAll<HTMLLabelElement>('[role="dialog"] label')].find((x) => x.textContent?.startsWith(label)); await click(l?.querySelector("input") ?? l, label); };
const open = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-event]")).toBeTruthy());
};
const openPlan = async () => {
  await open();
  await click(root.querySelector<HTMLElement>('button[aria-label="More"]'), "More");
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.includes("Copy a week’s plan"));
  await click(item, "Copy a week’s plan");
};
const copied = vi.fn(async (_text: string) => {});

beforeEach(() => {
  setUp(on(8, 9, 30));
  copied.mockClear();
  copied.mockImplementation(async () => {});
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(copied);
  lab.shared.rows = [
    row("plan", { title: "Planning", start: on(6, 10), end: on(6, 11) }),
    row("bday", { title: "Mum's birthday", start: on(9), end: on(10), repeat: "yearly" }),
    row("theirs", { title: "Not mine", start: on(8, 15), end: on(8, 16), host: ada, attendees: [] }),
    row("next", { title: "Next retro", start: on(14, 13), end: on(14, 14), host: ada, attendees: [me] }),
  ];
  lab.mine.rows = [row("own", { title: "Dentist", start: on(8, 16), end: on(8, 17) })];
});
afterEach(async () => { vi.restoreAllMocks(); await tearDown(); });

it("copies this person's week, with Only me events left out until they are ticked", async () => {
  await openPlan();
  expect(text()).toContain("- 10 – 11 AM: Planning");
  expect(text()).not.toContain("Not mine");
  expect(text()).not.toContain("Dentist");
  await tick("Dentist");
  expect(text()).toContain("- 4 – 5 PM: Dentist");
  await press("Copy");
  expect(copied).toHaveBeenCalledWith(text());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Copied. Paste it where you want it.");
  await tick("Planning");
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain("Copied.");
});

it("says only when they are busy, and a birthday keeps nobody busy", async () => {
  await openPlan();
  await tick("Say only when I am busy");
  expect(text()).toContain("- Busy 10 – 11 AM");
  expect(text()).not.toMatch(/Planning|birthday|all day/);
});

it("takes another week, and says when nothing is left or nothing is planned", async () => {
  await openPlan();
  await tick("Planning");
  await tick("Mum's birthday");
  expect(text()).toBeNull();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Everything is left out.");
  const select = need(document.querySelector<HTMLSelectElement>('[role="dialog"] select'), "week");
  const choose = (i: number) => act(async () => { select.value = need(select.options[i], "a week").value; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await choose(1);
  expect(text()).toContain("- 1 – 2 PM: Next retro");
  await choose(2);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Nothing of yours is planned that week.");
});

it("says so when it could not be copied", async () => {
  copied.mockImplementation(async () => { throw new Error("not allowed"); });
  await openPlan();
  await press("Copy");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Mini could not copy it here.");
  expect(document.activeElement?.tagName).toBe("TEXTAREA");
});
