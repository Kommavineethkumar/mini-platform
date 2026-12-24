// @vitest-environment happy-dom
// "Your next steps" (Labs, labsNextSteps): the list in the menu of the schedule, ticking off, and the event it comes from.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, click, lab, me, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { doneId, stepId } from "../src/cameOfIt";

const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const item = (words: string) => [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((m) => m.textContent?.includes(words));
const more = () => press("More");
const openList = async () => { await more(); await click(item("Your next steps"), "Your next steps"); await settle(); };
const rows = () => [...document.querySelectorAll<HTMLElement>(".ns-row")];
const step = (n: number, text: string, who: typeof me, due?: string) => ({ id: stepId(key(n), asha.id), seq: n, by: asha.id, value: { text, event: "a", start: on(5, 10), of: on(5, 10), at: n, name: "Asha", who, ...(due ? { due } : {}) } });

beforeEach(() => {
  setUp(on(7, 15));
  lab.settings = { labsNextSteps: true };
  lab.shared.rows = [row("a", { title: "Review", host: me, attendees: [asha, ben], start: on(5, 10), end: on(5, 11) })];
  lab.talk.rows = [step(1, "Send the numbers", me), step(2, "Book the room", me, "2024-02-06"), step(3, "Ask legal", ben)];
});
afterEach(tearDown);

it("lists what is the person's and what others took on, and ticks one off where it stands", async () => {
  await start();
  await more();
  expect(item("Your next steps")?.textContent).toContain("2 for you, 1 past the day it was due");
  await click(item("Your next steps"), "Your next steps");
  await settle();
  expect(rows().map((r) => r.querySelector(".ns-words")?.textContent)).toEqual(["Book the room", "Send the numbers", "Ask legal"]);
  expect(rows()[2]?.textContent).toContain("Ben · Review");
  await click(rows()[0]?.querySelector<HTMLInputElement>("input"), "tick");
  await settle();
  expect(lab.talk.get(doneId(stepId(key(2), asha.id)))?.value).toMatchObject({ done: true, name: "Rico" });
  expect(rows()[0]?.className).toContain("done");
  expect(rows()).toHaveLength(3);
  await click(rows()[0]?.querySelector<HTMLInputElement>("input"), "untick");
  await settle();
  expect(lab.talk.get(doneId(stepId(key(2), asha.id)))).toBeUndefined();
});

it("opens the meeting a step comes from, where it can be ticked off too", async () => {
  await start();
  await openList();
  await press("More for “Send the numbers”");
  await click(item("Open the meeting"), "Open the meeting");
  await settle();
  expect(document.querySelector(".ns-row")).toBeNull();
  expect(document.querySelector(".talk-steps")?.textContent).toContain("Send the numbers");
  await press("More for “Send the numbers”");
  await click(item("It is done"), "It is done");
  await settle();
  expect(document.querySelector(".talk-steps")?.textContent).toContain("Done. You ticked it off.");
  await setLabs({});
  await press("More for “Book the room”");
  expect(item("It is done")).toBeUndefined();
});

it("says so when nothing waits, and is not in the menu with the switch off", async () => {
  lab.talk.rows = [step(3, "Ask legal", ben)];
  lab.shared.rows = lab.shared.rows.map((r) => ({ ...r, value: { ...(r.value as object), host: asha } }));
  await start();
  await openList();
  expect(document.querySelector(".next-steps")?.textContent).toContain("Nothing waits for you.");
  await setLabs({});
  await settle();
  expect(document.querySelector(".next-steps")).toBeNull();
});
