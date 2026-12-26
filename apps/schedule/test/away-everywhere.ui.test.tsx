// @vitest-environment happy-dom
// Days away and open hours outside the week: in the Month as a mark, in the Agenda at the head of the day, and in everyone's day.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, lab, me, need, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { AwayValue } from "../src/away";
import type { Person } from "../src/model";

// Wednesday 7 February 2024, nine in the morning.
const on = (d: number, h = 0) => new Date(2024, 1, d, h).getTime();
const day = (d: number) => `2024-02-${String(d).padStart(2, "0")}`;
const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const tab = (name: string) => click([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((b) => b.textContent === name), name);
const start = async (view: string) => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); await settle(); await tab(view); };
const gone = (p: Person, from: number, to: number, o: Partial<AwayValue> = {}) => ({ id: `k~${p.id}`, by: p.id, seq: 5, value: { from: day(from), to: day(to), name: p.name, ...o } });
const offer = (p: Person, d: number) => ({ id: `${"a".repeat(32)}~${p.id}`, by: p.id, seq: 5, value: { day: day(d), from: 840, to: 960, each: 30, zone, name: p.name } });
const cell = (d: number) => need(root.querySelector<HTMLElement>(`.month-day[data-day="${day(d)}"]`), `day ${d}`);
const marks = (d: number) => [...cell(d).querySelectorAll(".month-mark")].map((b) => b.getAttribute("aria-label"));
const heads = () => [...root.querySelectorAll(".agenda-day")].map((g) => [g.getAttribute("data-day"), ...[...g.querySelectorAll(".day-says")].map((b) => b.textContent)]);
const about = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Who is away"]');

beforeEach(() => {
  setUp(on(7, 9));
  lab.shared.rows = [row("a", { title: "Planning", host: me, attendees: [asha, ben], start: on(8, 12), end: on(8, 13) })];
  lab.away.rows = [gone(asha, 8, 9, { cover: ben, words: "Back on Monday" }), gone(me, 9, 9)];
  lab.open.rows = [offer(ben, 8)];
});
afterEach(tearDown);

it("the Month marks the days, a press opens what the week opens, and the events stay where they are", async () => {
  await start("Month");
  expect(marks(7)).toEqual([]);
  expect(marks(8)).toEqual(["Asha away, Ben covers, Thu, Feb 8", "Ben: 4 open, Thu, Feb 8"]);
  expect(marks(9)).toEqual(["You and Asha away, Fri, Feb 9"]);
  // On the line of the day's number, so that no event moves down.
  expect(cell(8).firstElementChild?.querySelectorAll("button")).toHaveLength(3);
  expect(cell(8).querySelectorAll(".month-ev")).toHaveLength(1);
  // One Tab stop for the month: only the day that has it lets its marks have it too.
  expect(buttons(cell(8)).map((b) => b.tabIndex)).toEqual([-1, -1, -1, -1]);
  await act(async () => { need(cell(8).querySelector<HTMLElement>(".month-open"), "the day").focus(); });
  expect(buttons(cell(8)).map((b) => b.tabIndex)).toEqual([0, 0, 0, 0]);

  await click(cell(9).querySelector<HTMLElement>(".month-mark"), "who is away on Friday");
  expect(about()?.textContent).toContain("Back on Monday");
  await press("Change", need(about(), "the list"));
  expect(about()).toBeNull();
  expect(document.querySelector('.mini-dialog[role="dialog"]')?.textContent).toContain("Change your days away");
  await press("Close");
  await click(cell(8).querySelectorAll<HTMLElement>(".month-mark")[1], "the open times of Thursday");
  expect(document.querySelector('.mini-dialog[role="dialog"]')?.textContent).toContain("Open times with Ben");
});

it("a list of who is away that is open goes when nobody is any more", async () => {
  await start("Month");
  await click(cell(9).querySelector<HTMLElement>(".month-mark"), "who is away on Friday");
  await act(async () => { lab.away.rows = []; lab.away.tell(); });
  expect(about()).toBeNull();
  expect(marks(9)).toEqual([]);
  await act(async () => { lab.away.rows = [gone(asha, 9, 9)]; lab.away.tell(); });
  expect(marks(9)).toEqual(["Asha away, Fri, Feb 9"]);
  expect(about()).toBeNull();
});

it("the Agenda says it at the head of the day, also of a day with nothing planned, and a search leaves such a day out", async () => {
  await start("Agenda");
  expect(heads()).toEqual([[day(8), "Asha away, Ben covers", "Ben: 4 open"], [day(9), "You and Asha away"]]);
  // A day with nothing planned has no empty list.
  expect(root.querySelectorAll(".agenda-day ul")).toHaveLength(1);
  await click(root.querySelector<HTMLElement>(".day-says"), "who is away");
  expect(about()?.textContent).toContain("Thu, Feb 8 to Fri, Feb 9");
  await act(async () => { lab.shared.rows = []; lab.shared.tell(); });
  expect(root.querySelector(".agenda")?.textContent).toContain("Nothing is planned this week.");
  expect(heads()).toHaveLength(2);
  const search = need(root.querySelector<HTMLInputElement>('input[type="search"], .bar-search input'), "the search");
  await act(async () => { search.value = "zzz"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(heads()).toEqual([]);
});

it("in everyone's day a person who is away says so, and no time is called open while they are shown", async () => {
  lab.settings = { labsEveryonesDay: true };
  await start("Day");
  await setLabs({ labsEveryonesDay: true });
  await press("Next day");
  if (!root.querySelector(".together")) { await press("More"); await click([...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((m) => /everyone/i.test(m.textContent ?? "")), "everyone's day"); }
  expect([...root.querySelectorAll(".together-name")].map((n) => n.textContent)).toEqual(["You", "AshaAway", "Ben"]);
  expect(root.querySelector(".together-line")?.textContent).toContain("Asha is away, so no open time is marked. Leave out that column to see when the others are open.");
  expect(root.querySelector(".together-open")).toBeNull();
  expect(root.querySelector(".away-run")).toBeTruthy();
  await press("Leave out Asha");
  expect(root.querySelector(".together-open")).toBeTruthy();
});

it("a personal schedule has none of it", async () => {
  lab.shared.scope.kind = "personal";
  await start("Month");
  expect(root.querySelector(".month-mark")).toBeNull();
  await tab("Agenda");
  expect(root.querySelector(".day-says")).toBeNull();
});
