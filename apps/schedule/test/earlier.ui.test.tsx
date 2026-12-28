// @vitest-environment happy-dom
// "Earlier times of a meeting" (Labs, labsEarlier) in the event's dialog.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, click, lab, me, need, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { stepId, taskId } from "../src/cameOfIt";
import { placeId, pointId, type Point } from "../src/talk";

// Friday 9 February 2024; the daily standup began on the 1st.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const place = (d: number) => ({ event: "a", start: on(d, 12), of: on(1, 12) });
const point = (n: number, text: string, d: number) => ({ id: pointId(key(n), asha.id), seq: n, by: asha.id, value: { text, ...place(d), at: n * 1000, name: asha.name } });
const step = (n: number, text: string, d: number) => ({ id: stepId(key(n), asha.id), seq: n, by: asha.id, value: { text, ...place(d), at: n * 1000, name: asha.name, who: asha } });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const openEvent = async (nth: number) => { await click([...root.querySelectorAll<HTMLElement>(".ev-body")].filter((e) => e.textContent?.includes("Standup"))[nth], "the event"); await settle(); };
const thread = () => document.querySelector<HTMLElement>(".earlier");
const days = () => [...document.querySelectorAll(".ear-time")].map((t) => t.textContent);
const written = () => lab.talk.rows.filter((r) => r.by === me.id).map((r) => (r.value as Point).text);

beforeEach(() => {
  setUp(on(9, 9));
  lab.settings = { labsEarlier: true };
  lab.shared.rows = [row("a", { title: "Standup", host: asha, attendees: [me], start: on(1, 12), end: on(1, 13), repeat: "daily" })];
  lab.talk.rows = [step(1, "Send the numbers", 8), point(2, "Hiring", 7), step(3, "Book the room", 6), { id: taskId(stepId(key(3), asha.id)), seq: 9, by: asha.id, value: { state: "made", name: "Asha", task: "t-7" } }, step(4, "Old one", 5), step(5, "Older one", 2)];
});
afterEach(tearDown);

it("is not there while the switch is off, nor for the first time", async () => {
  lab.settings = {};
  await start();
  await openEvent(5);
  expect(document.querySelector(".mini-dialog")).toBeTruthy();
  expect(thread()).toBeNull();
  await setLabs({ labsEarlier: true });
  expect(thread()?.textContent).toMatch(/^EarlierThu, Feb 8: 1 next step/);
});

it("opens to the last dates, with more behind a press, and leads to the task a step became", async () => {
  await start();
  await openEvent(5);
  expect(days()).toEqual([]);
  await click(need(thread(), "the thread").querySelector<HTMLElement>(".ear-toggle"), "Earlier");
  expect(days()).toEqual([expect.stringContaining("Send the numbers"), expect.stringContaining("HiringNot talked about"), expect.stringContaining("Book the room")]);
  await press("Show 2 more");
  expect(days()).toHaveLength(5);
  expect(document.activeElement?.textContent).toMatch(/Feb 5/);
  await click(button("Open the task “Book the room”"), "the task");
  expect(lab.openView).toHaveBeenLastCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t-7" } });
});

it("puts a step on the list of this time in the person's own words, and brings a point nobody got to", async () => {
  await start();
  await openEvent(5);
  await click(need(thread(), "the thread").querySelector<HTMLElement>(".ear-toggle"), "Earlier");
  await click(button("Talk about “Send the numbers” again"), "again");
  await settle();
  expect(written()).toEqual(["Send the numbers (Asha)"]);
  expect(button("Talk about “Send the numbers” again")).toBeUndefined();
  expect(thread()?.textContent).toContain("On the list for this time");
  await click(button("Talk about “Hiring” again"), "again");
  await settle();
  expect(lab.talk.rows.find((r) => r.id === placeId(pointId(key(2), asha.id)))?.value).toEqual(place(9));
  expect(document.querySelector(".talk-row")?.parentElement?.textContent).toContain("Hiring");
  // The step itself is as it was.
  expect(lab.talk.rows.find((r) => r.id === stepId(key(1), asha.id))?.value).toMatchObject(place(8));
});

it("only shows them to somebody who cannot write here, or once this time is over", async () => {
  lab.talk.readOnly = true;
  await start();
  await openEvent(5);
  await click(need(thread(), "the thread").querySelector<HTMLElement>(".ear-toggle"), "Earlier");
  expect(thread()?.textContent).toContain("Send the numbers");
  expect(button("Talk about “Send the numbers” again")).toBeUndefined();
});
