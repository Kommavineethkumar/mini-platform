// @vitest-environment happy-dom
// The Calendar view: a team by day, a person's own month, the day beside it, a history, the filters and the keyboard.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { body, button, click, fake, local, LOCAL, mount, must, post, request, reset, root, saveLocal, send, settle, SHARED, state } from "./labsHarness";
import { joinRooms, makeRoom } from "./roomHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import type { DaysValue } from "../src/checkinDays";
import { key as keyOf } from "../src/service";

// A Wednesday.
const NOW = local(2026, 12, 16, 15), zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const people = [{ id: "me1", name: "Me", role: "member" }, { id: "u1", name: "Asha", role: "member" }, { id: "u2", name: "Ben", role: "member" }];
const asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" };
const feed = [
  post("a3", local(2026, 12, 16, 9), body("- Shipped the export", "", ""), asha),
  post("a2", local(2026, 12, 15, 9), body("- Drew the grid", "", "- Test phone"), asha, "at_risk"),
  post("a1", local(2026, 12, 14, 9), body("- Read the brief", "", "- Test phone"), asha, "off_track"),
  post("b1", local(2026, 12, 14, 10), body("- Called the supplier", "", ""), ben),
];
const tab = (name: string) => must([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find(t => t.textContent === name), name);
const calendar = async () => { await act(async () => { tab("Calendar").click(); }); await settle(); };
/** The latest day of that name on the page. */
const square = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>(".cal-cell")].filter(c => c.getAttribute("aria-label")?.startsWith(label)).at(-1), label);
const labels = (row: number) => [...must(root.querySelectorAll(".cal-team tbody tr")[row], "row").querySelectorAll(".cal-cell")].map(c => c.getAttribute("aria-label")?.split(": ")[1]);
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(); };
const key = async (name: string, more: KeyboardEventInit = {}) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more })); }); await settle(); };
const side = () => root.querySelector(".cal-side")?.textContent ?? "";
const agree = (days: number[], at = local(2026, 12, 1)) => {
  const room = makeRoom<DaysValue>("days");
  room.put("days", { kind: "days", days, time: "11:00", zone, name: "Asha" }, "u1", at);
  joinRooms([room]);
  return room;
};
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); Object.assign(state, { context: SHARED, updates: feed, people }); joinRooms([makeRoom<DaysValue>("days")]); });
afterEach(async () => { delete (fake as Record<string, unknown>).collab; await reset(); vi.useRealTimers(); });

it("shows a team by day in words, and leaves out a weekend nobody used", async () => {
  await mount(App); await calendar();
  expect(root.querySelectorAll(".cal-team thead th")).toHaveLength(11);
  expect([...root.querySelectorAll(".cal-name > :first-child")].map(n => n.textContent)).toEqual(["Me", "Asha", "Ben"]);
  expect(labels(1).slice(5)).toEqual(["Off track, 1 thing in the way", "At risk, 1 thing in the way", "On track", "Still to come", "Still to come"]);
  expect(root.querySelector(".cal-line")?.textContent).toBe("4 check-ins from 2 people. Something was in the way in 2 of them.");
  expect(root.textContent).toContain("Saturday and Sunday are left out");
});

it("calls a day one without a check-in only where the project agreed on it", async () => {
  const room = agree([1, 3]);
  room.put("a:2026-12-16~u2", { kind: "away", day: "2026-12-16", name: "Ben" }, "u2", NOW - 1000);
  await mount(App); await calendar();
  const words = (row: number) => [...must(root.querySelectorAll(".cal-team tbody tr")[row], "row").querySelectorAll(".cal-cell")].map(c => c.getAttribute("data-look"));
  // Ben: nothing on Tuesday, which nobody agreed on, and away on Wednesday by his own word. Me: today is not over.
  expect(words(2).slice(5, 8)).toEqual(["on_track", "quiet", "away"]);
  expect(words(0).slice(5, 8)).toEqual(["quiet", "quiet", "open"]);
});

it("opens a day beside the grid, steps on from it, and Escape gives the keyboard back", async () => {
  await mount(App); await calendar();
  await press(square("Asha, Tuesday"));
  expect(side()).toContain("Drew the grid");
  expect(side()).toContain("Test phone");
  await click("Previous day");
  expect(side()).toContain("Read the brief");
  await click("Next person");
  expect(side()).toContain("Called the supplier");
  await act(async () => { must(root.querySelector<HTMLElement>(".cal-side-title"), "title").focus(); });
  await key("Escape");
  expect(root.querySelector(".cal-side")).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Ben, Monday/);
});

it("tells a person's history: what stood in the way and when it cleared", async () => {
  await mount(App); await calendar();
  await press(must(root.querySelector<HTMLElement>('[aria-label="Asha. Show the history"]'), "Asha"));
  expect(side()).toMatch(/Test phone\s*In 2 check-ins, from .*14.* to .*15.*\. Cleared by .*16/);
  expect(side()).toContain("Shipped the export");
  await press(must(root.querySelector<HTMLElement>(".cal-stood"), "blocker"));
  expect(side()).toContain("Drew the grid");
});

it("goes from square to square with the keyboard, with one stop for Tab", async () => {
  await mount(App); await calendar();
  const stops = () => [...root.querySelectorAll<HTMLElement>(".cal-team [data-at]")].filter(e => e.tabIndex === 0);
  expect(stops()).toHaveLength(1);
  await act(async () => { stops()[0]?.focus(); });
  expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Me, Wednesday/);
  await key("ArrowDown"); await key("ArrowLeft");
  expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Asha, Tuesday/);
  await key("Home");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Asha. Show the history");
  await key("End"); await key("PageUp");
  expect(stops()).toHaveLength(1);
  expect(document.activeElement?.classList.contains("cal-cell")).toBe(true);
});

it("filters by health, by what is in the way and by words", async () => {
  await mount(App); await calendar();
  await press(must([...root.querySelectorAll<HTMLElement>(".cal-find button")].find(b => b.textContent?.startsWith("Something in the way")), "chip"));
  expect(root.querySelectorAll(".cal-team tbody tr")).toHaveLength(1);
  expect(square("Asha, Wednesday").getAttribute("aria-label")).toContain("the filter leaves out");
  await press(must(button("Show everything"), "clear"));
  expect(root.querySelectorAll(".cal-team tbody tr")).toHaveLength(3);
  const find = must(root.querySelector<HTMLInputElement>('[aria-label="Find a person or words"]'), "search");
  await act(async () => { find.value = "nothing like it"; find.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(root.textContent).toContain("No check-ins match on these days");
});

it("asks for the earlier check-ins by itself when somebody goes back past them", async () => {
  const many = Array.from({ length: 50 }, (_, i) => post(`x${i}`, local(2026, 12, 16, 9) - i * 4 * 3_600_000, body("- Work", "", ""), asha));
  state.updates = many;
  await mount(App); await calendar();
  const asked = () => request.mock.calls.filter(c => String(c[2]).includes("limit=200")).length;
  // Two weeks reach back past the fifty newest at once.
  expect(asked()).toBe(1);
});

/** Three a day of Asha's, back from today: 450 of them end 150 days ago. */
const lots = (n: number) => Array.from({ length: n }, (_, i) => post(`x${String(n - i).padStart(4, "0")}`, local(2026, 12, 16, 9) - Math.floor(i / 3) * 86_400_000 - (i % 3) * 60_000, body(`- Work ${i}`, "", ""), asha));
const goTo = async (day: string) => { const f = must(root.querySelector<HTMLInputElement>('[aria-label="Go to a date"]'), "date"); await act(async () => { f.value = day; f.dispatchEvent(new Event("input", { bubbles: true })); }); for (let i = 0; i < 4; i++) await settle(); };
const pages = () => request.mock.calls.filter(c => String(c[2]).includes("before=")).length;

it("reads on past the newest 200, a page at a time and only as far as the days that show", async () => {
  state.updates = lots(650);
  await mount(App); await calendar();
  expect(pages()).toBe(0);
  await goTo("2026-09-16");
  expect(pages()).toBe(1);
  expect(square("Asha, Wednesday").getAttribute("aria-label")).toContain("3 check-ins");
  await press(square("Asha, Wednesday"));
  expect(side()).toContain("Work 27");
  expect(side()).not.toContain("Show in the list");
  expect(side()).not.toContain("Reply");
  // The end: nothing before it, and no word about a limit.
  await goTo("2026-05-14");
  expect(root.textContent).not.toContain("Only the newest");
  expect(must(button("Earlier days"), "back").disabled).toBe(true);
  // What was read stays while another view shows.
  const before = pages();
  await act(async () => { tab("Check-ins").click(); }); await settle(); await calendar();
  expect(pages()).toBe(before);
});

it("goes back past the newest 200 of one's own, to the first one kept here", async () => {
  state.context = LOCAL;
  const all = lots(300).map(u => ({ ...u, author: { name: "You" } }));
  saveLocal(all.slice(0, 200));
  state.store.set(`${keyOf(LOCAL, "updates")}-past:2026`, all.slice(200));
  await mount(App); await calendar();
  await goTo("2026-10-05");
  expect(square("Monday, October 5").getAttribute("aria-label")).toContain("3 check-ins");
  expect(root.textContent).not.toContain("The first check-in kept here");
  await goTo("2026-09-16");
  expect(root.textContent).toContain("The first check-in kept here is from Sep 8.");
});

it("says where it stops with a portal that cannot look further back", async () => {
  state.updates = lots(450);
  const plain = must(request.getMockImplementation(), "request");
  request.mockImplementation((a, m, path, b) => plain(a, m, path.replace(/&before=.*/, ""), b));
  try {
    await mount(App); await calendar();
    await goTo("2026-09-01");
    expect(pages()).toBe(1);
    expect(root.textContent).toContain("Only the newest 200 check-ins are here.");
  } finally { request.mockImplementation(plain); }
});

it("keeps what it read when the project cannot be reached, and says so", async () => {
  await mount(App); await calendar();
  request.mockImplementationOnce(async () => { throw { code: "upstream_error" }; });
  await send("portal.resync", {});
  expect(root.textContent).toContain("Showing what was read before.");
  expect(root.querySelectorAll(".cal-team tbody tr")).toHaveLength(3);
});

it("is a month in a person's own workspace, with their history and a way to today's check-in", async () => {
  state.context = { workspace: "local:one" };
  saveLocal([post("2", local(2026, 12, 15), body("- Fixed the tap", "", "- Needs a part")), post("1", local(2026, 12, 1), body("- Planned", "", ""))]);
  await mount(App); await calendar();
  expect(root.querySelector(".cal-title")?.textContent).toBe("December 2026");
  expect(root.querySelectorAll(".cal-month tbody tr")).toHaveLength(5);
  await press(square("Wednesday"));
  expect(root.querySelectorAll(".cal-month .cal-cell")).toHaveLength(35);
  await click("Your history");
  expect(side()).toContain("Still there in the latest one.");
});

it("starts the empty calendar at the form", async () => {
  state.updates = [];
  await mount(App); await calendar();
  await click("Write a check-in");
  expect(tab("Check-ins").getAttribute("aria-selected")).toBe("true");
});
