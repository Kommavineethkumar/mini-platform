// @vitest-environment happy-dom
// A meeting shows what became of the next steps of its earlier times: the step itself, so ticked off here it is done there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, buttons, click, lab, me, need, openFolds, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { doneId, stepId, taskId } from "../src/cameOfIt";

// Friday 9 February 2024; the daily standup began on the 1st.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const step = (n: number, text: string, d: number, who = asha) => ({ id: stepId(key(n), asha.id), seq: n, by: asha.id, value: { text, event: "a", start: on(d, 12), of: on(1, 12), at: n * 1000, name: asha.name, who } });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const openEvent = async (nth: number) => { await click([...root.querySelectorAll<HTMLElement>(".ev-body")].filter((e) => e.textContent?.includes("Standup"))[nth], "the event"); await openFolds(); await settle(); };
const list = () => [...document.querySelectorAll<HTMLElement>(".talk-steps")].find((x) => x.querySelector("h4")?.textContent?.startsWith("Since last time"));
const words = () => [...(list()?.querySelectorAll(".talk-step-words") ?? [])].map((x) => x.textContent?.replace(/\s+/g, " "));
const menu = async (i: number, item: string, all = [item]) => {
  const more = need(list()?.querySelectorAll<HTMLElement>('.talk-step button[aria-haspopup="menu"]')[i], "More");
  await act(async () => more.focus());
  await click(more, "More");
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items.map((x) => x.textContent)).toEqual(all);
  await click(items.find((m) => m.textContent === item), item);
};

beforeEach(() => {
  setUp(on(9, 9));
  lab.shared.rows = [row("a", { title: "Standup", host: asha, attendees: [me], start: on(1, 12), end: on(1, 13), repeat: "daily" })];
  lab.talk.rows = [step(1, "Send the numbers", 8), step(2, "Book the room", 7, me)];
});
afterEach(tearDown);

it("lists them at the next time and at no other, with whose they are, and ticks one off where it was made", async () => {
  await start();
  // Thursday's is over: its own step stands there as its next step.
  await openEvent(4);
  expect(list()).toBeUndefined();
  await click(document.querySelector<HTMLElement>('.mini-dialog button[aria-label="Close"]'), "Close");
  await vi.waitFor(() => expect(document.querySelector(".mini-dialog")).toBeNull());

  await openEvent(5);
  expect(list()?.querySelector("h4")?.textContent).toBe("Since last time: 2 still open");
  expect(words()).toEqual(["Send the numbers · Asha", "Book the room · You, from Wed, Feb 7"]);
  await menu(1, "It is done");
  expect(lab.talk.rows.find((r) => r.id === doneId(stepId(key(2), asha.id)))).toMatchObject({ by: me.id, value: { done: true } });
  // It stays in sight as done, and can be taken back there.
  expect(list()?.querySelector("h4")?.textContent).toBe("Since last time: 1 done, 1 still open");
  expect([...(list()?.querySelectorAll(".talk-step-words.done") ?? [])].map((x) => x.textContent)).toEqual(["Book the room · You, from Wed, Feb 7"]);
  expect(list()?.textContent).toContain("Done. You ticked it off.");
  expect(document.querySelector(".talk-said")?.textContent).toContain("“Book the room” is done.");
  // The row that is left has the keyboard, and there is a way back.
  expect(list()?.contains(document.activeElement)).toBe(true);
  await press("Undo");
  expect(list()?.querySelector("h4")?.textContent).toBe("Since last time: 2 still open");
  await menu(0, "It is done");
  await menu(1, "Not done after all");
  expect(list()?.querySelector("h4")?.textContent).toBe("Since last time: 2 still open");
});

it("shows three, then the rest, and one that is on the Board opens its task", async () => {
  lab.talk.rows = [...[1, 2, 3, 4, 5].map((n) => step(n, `Step ${n}`, 8)), { id: taskId(stepId(key(1), asha.id)), seq: 9, by: asha.id, value: { state: "made", name: "Asha", task: "t-7" } }];
  await start();
  await openEvent(5);
  expect(words()).toHaveLength(3);
  expect(buttons(need(list(), "the list")).some((b) => b.textContent === "On the Board")).toBe(true);
  await press("Show 2 more");
  expect(words()).toHaveLength(5);
  expect(document.activeElement?.closest(".talk-step")?.textContent).toContain("Step 4");
});
