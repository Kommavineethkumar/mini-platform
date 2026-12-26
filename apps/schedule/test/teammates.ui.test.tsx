// @vitest-environment happy-dom
// Who a name on an event is: a teammate whose Schedule was never open is still that teammate, offered under People, and named in a
// title they go on the event in one press.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, buttons, click, field, lab, me, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { parsePeople } from "../src/form";
import type { ScheduleEvent } from "../src/model";
import { peopleToAdd, withTeam } from "../src/teammates";

const CARA = { id: "u7", name: "Cara Lindqvist" }, BEN = { id: "u3", name: "Ben" }, TEAM = [me, BEN, CARA];
const people = () => [...document.querySelectorAll(".people-here button")].map((b) => b.textContent);
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(root.querySelector(".grid")).toBeTruthy()); };
const fresh = async () => { await press("New event"); await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const more = () => press(buttons().find((b) => b.textContent?.startsWith("More options"))?.textContent?.trim() ?? "");
const attendees = () => (lab.shared.rows[0]?.value as ScheduleEvent | undefined)?.attendees;

beforeEach(() => {
  setUp(new Date(2024, 1, 5, 9, 10).getTime());
  lab.actions = [{ id: "teamboard.project.people.v1" }];
  lab.call.mockImplementation(async (action) => (action === "teamboard.project.people.v1" ? { people: TEAM } : {}));
});
afterEach(tearDown);

it("takes a first name for the one teammate who has it, and leaves one that two have", () => {
  expect(parsePeople("cara, Ben, Dana", TEAM)).toEqual([CARA, BEN, { id: "name:dana", name: "Dana" }]);
  expect(parsePeople("Cara", [CARA, { id: "u8", name: "Cara Oduya" }])).toEqual([{ id: "name:cara", name: "Cara" }]);
  // A name typed on an older event does not stand in the teammate's way.
  expect(parsePeople("Cara", [{ id: "name:cara", name: "Cara" }, CARA])).toEqual([CARA]);
  expect(parsePeople("Dana", [{ id: "name:dana", name: "Dana" }])).toEqual([{ id: "name:dana", name: "Dana" }]);
  expect(withTeam([BEN], TEAM)).toEqual([BEN, me, CARA]);
});

it("offers who is not on it yet, and puts the one picked in place of the name being typed", () => {
  const offered = (typed: string) => peopleToAdd(typed, TEAM, me).map((o) => o.people);
  expect(offered("")).toEqual(["Ben", "Cara Lindqvist"]);
  expect(offered("Ben")).toEqual(["Ben, Cara Lindqvist"]);
  expect(offered("Ben, ca")).toEqual(["Ben, Cara Lindqvist"]);
  expect(offered("lin")).toEqual(["Cara Lindqvist"]);
  expect(offered("Sam from Northwind")).toEqual([]);
  expect(offered("Sam from Northwind,")).toEqual(["Sam from Northwind, Ben", "Sam from Northwind, Cara Lindqvist"]);
});

it("adds a teammate in one press, as themselves", async () => {
  await start(); await fresh();
  await type("Title", "Plan the week"); await more();
  await vi.waitFor(() => expect(people()).toEqual(["Ben", "Cara Lindqvist"]));
  await press("Add Cara Lindqvist");
  expect([field("People").value, people()]).toEqual(["Cara Lindqvist", ["Ben"]]);
  await press("Create event");
  expect(attendees()).toEqual([CARA]);
});

it("moves a teammate and a time from the title in the same press, and never somebody who is only a name", async () => {
  await start(); await fresh();
  await type("Title", "Plan the week with Cara 10:45");
  await press("Set to Mon, Feb 5, 10:45 – 11:45 AM, with Cara Lindqvist");
  expect(field("Title").value).toBe("Plan the week with Cara");
  await press("Create event");
  expect(attendees()).toEqual([CARA]);
  await fresh();
  await type("Title", "Lunch with Ben");
  expect(button("Add Ben")).toBeTruthy();
  await type("Title", "Lunch with Dana");
  expect(document.querySelector(".title-time")?.textContent).toBe("");
});

it("asks who is here for an event that is there already only once its People field is open", async () => {
  lab.shared.rows = [row("a", { title: "Workshop", start: new Date(2024, 1, 6, 9).getTime(), end: new Date(2024, 1, 6, 10).getTime() })];
  const asks = () => lab.call.mock.calls.filter(([a]) => a === "teamboard.project.people.v1").length;
  await start();
  await click(root.querySelector<HTMLElement>("button[data-event]"), "Workshop");
  expect(asks()).toBe(0);
  await more();
  await vi.waitFor(() => expect(people()).toEqual(["Ben", "Cara Lindqvist"]));
  await press("Add Ben"); await press("Save");
  expect(attendees()).toEqual([BEN]);
});

it("asks nobody and offers nobody where the Board does not say who is here", async () => {
  lab.actions = [];
  await start(); await fresh(); await more();
  expect(people()).toEqual([]);
  expect(lab.call.mock.calls.filter(([a]) => a === "teamboard.project.people.v1")).toEqual([]);
});
