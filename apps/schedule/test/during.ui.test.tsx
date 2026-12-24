// @vitest-environment happy-dom
// "While a meeting is on" (Labs, labsDuring): the card in Up next.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, lab, me, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { outcomeId } from "../src/cameOfIt";
import { pointId, tickId } from "../src/talk";

// Wednesday 7 February 2024, a quarter past ten, fifteen minutes into the review.
const on = (h: number, m = 0) => new Date(2024, 1, 7, h, m).getTime();
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const card = () => document.querySelector<HTMLElement>(".during");
const line = () => card()?.querySelector<HTMLInputElement>(".du-write input") as HTMLInputElement;
const type = (input: HTMLInputElement, text: string) => act(async () => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
const written = () => [...lab.talk.rows].map((r) => r.value as { text?: string; about?: string; done?: boolean; who?: { id: string } });
const p = (n: number, text: string) => ({ id: pointId(key(n), asha.id), seq: n, by: asha.id, value: { text, event: "a", start: on(10), of: on(10), at: n, name: "Asha" } });

beforeEach(() => {
  setUp(on(10, 15));
  lab.settings = { labsDuring: true };
  lab.shared.rows = [row("a", { title: "Review", host: me, attendees: [asha, ben], start: on(10), end: on(11) })];
  lab.talk.rows = [p(1, "Date"), p(2, "Support hours")];
});
afterEach(tearDown);

it("shows the point the meeting is at, and goes on to the next with one press; nothing with the switch off", async () => {
  await start();
  expect(card()?.querySelector(".du-words")?.textContent).toBe("Point 1 of 2 · About 22 min eachDateThen Support hours");
  await press("Done with “Date”");
  await settle();
  expect(card()?.querySelector(".du-words")?.textContent).toBe("Point 2 of 2Support hours");
  await press("Done with “Support hours”");
  await settle();
  expect(card()?.textContent).toContain("Every point is ticked off.");
  await act(async () => { lab.settings = {}; lab.onSettings?.({}); });
  expect(card()).toBeNull();
});

it("writes down what the point came to, ticks it off and is ready for the next", async () => {
  await start();
  await type(line(), "  The 14th  ");
  await press("Write it down");
  await settle();
  expect(written()).toContainEqual(expect.objectContaining({ text: "The 14th", about: "Date" }));
  expect(card()?.querySelector(".du-point")?.textContent).toBe("Support hours");
  expect(line().value).toBe("");
  expect(card()?.textContent).toContain("1 decision");
});

it("keeps what is being typed with its point when somebody else ticks that one off", async () => {
  await start();
  await type(line(), "The 14th");
  await act(async () => { lab.talk.write([{ op: "set", id: tickId(pointId(key(1), asha.id)), value: { done: true } }], asha.id); });
  await settle();
  expect(card()?.querySelector(".du-point")?.textContent).toBe("Date");
  await press("Write it down");
  await settle();
  expect(written()).toContainEqual(expect.objectContaining({ text: "The 14th", about: "Date" }));
  expect(written()).not.toContainEqual(expect.objectContaining({ about: "Support hours" }));
});

it("keeps what was typed, and which point it was for, while the person looks at the Agenda", async () => {
  await start();
  await type(line(), "The 14th");
  await press("Agenda");
  await settle();
  expect(card()).toBeNull();
  await act(async () => { lab.talk.write([{ op: "set", id: tickId(pointId(key(1), asha.id)), value: { done: true } }], asha.id); });
  await press("Week");
  await settle();
  expect(line().value).toBe("The 14th");
  expect(card()?.querySelector(".du-point")?.textContent).toBe("Date");
  await press("Write it down");
  await settle();
  expect(written()).toContainEqual(expect.objectContaining({ text: "The 14th", about: "Date" }));
  expect(card()?.querySelector(".du-point")?.textContent).toBe("Support hours");
});

it("says whose words are there first, and writes over them only when asked again", async () => {
  await start();
  await type(line(), "The 14th");
  await act(async () => { lab.talk.write([{ op: "set", id: outcomeId(pointId(key(1), asha.id), on(10)), value: { event: "a", start: on(10), of: on(10), at: 5, text: "The 15th", name: "Asha", about: "Date" } }], asha.id); });
  await press("Write it down");
  await settle();
  expect(card()?.textContent).toContain("Asha wrote “The 15th” there a moment ago.");
  expect(line().value).toBe("The 14th");
  expect(written()).not.toContainEqual(expect.objectContaining({ text: "The 14th" }));
  await press("Write it down");
  await settle();
  expect(written()).toContainEqual(expect.objectContaining({ text: "The 14th", about: "Date" }));
  expect(line().value).toBe("");
});

it("takes a next step for the person, and a decision of its own when there is nothing to talk about", async () => {
  lab.talk.rows = [];
  await start();
  expect(line().placeholder).toBe("Write down a decision");
  await type(line(), "Ship it");
  await press("Write it down");
  await settle();
  expect(written()).toContainEqual(expect.objectContaining({ text: "Ship it" }));
  await press("Next step");
  await type(card()?.querySelector<HTMLInputElement>(".talk-add input") as HTMLInputElement, "Book the room");
  await press("Add");
  await settle();
  expect(written()).toContainEqual(expect.objectContaining({ text: "Book the room", who: me }));
});

it("is not there for time of one's own with nothing to go through, nor before the start", async () => {
  lab.talk.rows = [];
  lab.shared.rows = [row("a", { title: "Focus", host: me, attendees: [], start: on(10), end: on(11) }), row("b", { title: "Soon", host: me, attendees: [asha], start: on(10, 20), end: on(11) })];
  await start();
  expect(card()).toBeNull();
});
