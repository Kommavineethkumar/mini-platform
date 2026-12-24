// @vitest-environment happy-dom
// "Second clock" (Labs) in the whole app. The zone chosen is UTC+5:30 or another one, so the test holds in any zone it runs in.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, buttons, click, field, lab, need, press, root, row, setLabs, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { atMinute } from "../src/model";
import { CLOCK_KEY, clockIn } from "../src/secondClock";

// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const TOKYO = { zone: "Asia/Tokyo", name: "Tokyo" };
const zoneHours = (within: ParentNode = root) => [...within.querySelectorAll(".zone-hour")];
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const radios = () => [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
const radio = (city: string) => radios().find((r) => r.closest("label")?.textContent?.startsWith(city));
const h12 = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? true;
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await act(async () => {});
};
const kvCalls = () => lab.cap.mock.calls.filter(([, , input]) => input.key === CLOCK_KEY).map(([, op, input]) => [op, input.value]);

beforeEach(() => {
  setUp(on(7, 9, 5));
  lab.settings = { labsSecondClock: true };
  lab.shared.rows = [row("a", { title: "Planning", start: on(7, 12), end: on(7, 13) })];
});
afterEach(tearDown);

it("shows no trace and reads nothing with the lab off", async () => {
  lab.settings = {};
  lab.kv.set(CLOCK_KEY, TOKYO);
  await start();
  expect(root.querySelector(".clock-head, .zone-hour, .two-clocks")).toBeNull();
  expect(root.querySelector(".ev-body")?.getAttribute("aria-label")).not.toContain("Tokyo");
  expect(kvCalls()).toEqual([]);
});

it("chooses a zone from a search, names it, remembers it, and shows it beside the hours", async () => {
  await start();
  expect(zoneHours()).toHaveLength(0);
  await press("Add a second clock");
  expect(dialog()?.getAttribute("aria-label")).toBe("Second clock");
  expect(button("Show this clock")?.disabled).toBe(true);
  await type("City, country or time zone", "japan");
  expect(radios()).toHaveLength(1);
  await click(radio("Tokyo"), "Tokyo");
  expect(field("Short name").value).toBe("Tokyo");
  await type("Short name", "Tokyo team");
  await press("Show this clock");
  expect(dialog()).toBeNull();
  expect(kvCalls().at(-1)).toEqual(["set", { zone: "Asia/Tokyo", name: "Tokyo team" }]);
  expect(root.querySelector(".two-clocks")).toBeTruthy();
  expect(zoneHours(need(root.querySelector(".grid-body > .gutter"), "the hours"))).toHaveLength(23);
  expect(zoneHours()[8]?.textContent).toContain(clockIn(atMinute(on(7, 0), 9 * 60), "Asia/Tokyo", h12));
  const name = need(buttons(root).find((b) => b.getAttribute("aria-label") === "Tokyo team, change the second clock"), "the name");
  expect(document.activeElement).toBe(name);
  expect(root.querySelector(".ev-body")?.getAttribute("aria-label")).toContain("in Tokyo team");
});

it("remembers it from last time in Week and Day, says it under an event's times, and goes at once when switched off", async () => {
  lab.kv.set(CLOCK_KEY, TOKYO);
  await start();
  expect(zoneHours()).toHaveLength(23);
  await press("Day");
  expect(zoneHours()).toHaveLength(23);
  await press("New event");
  await type("Date", "2024-02-08");
  await type("Starts", "10:00");
  await type("Ends", "10:30");
  const said = () => [...document.querySelectorAll(".when-said")].map((p) => p.textContent).find((t) => t?.includes("in Tokyo"));
  expect(said()).toContain(`${clockIn(on(8, 10), "Asia/Tokyo", h12)} to `);
  await setLabs({});
  expect(said()).toBeUndefined();
  expect(root.querySelector(".clock-head, .zone-hour, .two-clocks")).toBeNull();
  expect(lab.kv.get(CLOCK_KEY)).toEqual(TOKYO);
  await setLabs({ labsSecondClock: true });
  expect(said()).toBeTruthy();
});

it("changes and removes it", async () => {
  lab.kv.set(CLOCK_KEY, TOKYO);
  await start();
  await press("Tokyo, change the second clock");
  expect(radio("Tokyo")?.checked).toBe(true);
  await click(radio("London"), "London");
  expect(field("Short name").value).toBe("London");
  await press("Cancel");
  expect(button("Tokyo, change the second clock")).toBeTruthy();
  await press("Tokyo, change the second clock");
  await press("Remove clock");
  expect(kvCalls().at(-1)).toEqual(["delete", undefined]);
  expect(zoneHours()).toHaveLength(0);
  expect(document.activeElement).toBe(button("Add a second clock"));
});

it("works for this session when storage fails, ignores nonsense, and says when nothing matches", async () => {
  lab.kv.set(CLOCK_KEY, { zone: "Mars/Olympus", name: 4 });
  await start();
  expect(zoneHours()).toHaveLength(0);
  lab.kvFails = true;
  await press("Add a second clock");
  await type("City, country or time zone", "qqq");
  expect(dialog()?.textContent).toContain("No time zone matches.");
  await type("City, country or time zone", "london");
  await act(async () => { field("City, country or time zone").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await type("Short name", "A name that is far too long");
  expect(button("Show this clock")?.disabled).toBe(true);
  await type("Short name", "HQ");
  await press("Show this clock");
  expect(button("HQ, change the second clock")).toBeTruthy();
  // The day names beside it are hidden from screen readers; the clock is not.
  expect(button("HQ, change the second clock")?.closest("[aria-hidden]")).toBeNull();
});

it("a day on which the clocks change there carries its own times, and the week says so", async () => {
  const prior = process.env.TZ;
  process.env.TZ = "Asia/Kolkata";
  try {
    vi.setSystemTime(new Date(2024, 2, 6, 9).getTime());
    lab.kv.set(CLOCK_KEY, { zone: "America/New_York", name: "New York" });
    // The week shown starts on Sunday or Monday by locale: the change is on Sunday 10 March.
    await start();
    await press("Day");
    for (let i = 0; i < 4; i++) await press("Next day");
    expect(root.querySelector(".clock-shift")).toBeNull();
    await press("Week");
    expect(root.querySelector(".clock-shift")?.textContent).toMatch(/^Clocks change this week\. On [^,]+, the times in New York/);
    const withOwn = [...root.querySelectorAll(".col")].filter((c) => c.querySelector(".zone-hour.own"));
    expect(withOwn).toHaveLength(1);
    expect([...root.querySelectorAll(".day-head .dom")].map((d) => d.textContent)[[...root.querySelectorAll(".col")].indexOf(need(withOwn[0], "the day"))]).toBe("10");
  } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
});
