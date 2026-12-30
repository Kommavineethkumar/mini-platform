// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const LAB = "labsBestHours", READ = "focus.digest.list.v1", MIN = 60_000;
const NOW = new Date(2026, 5, 24, 18); // a Wednesday evening, local time
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const section = () => root.querySelector(".best-hours");
const press = async (text: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === text); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.click(); }); await flush(); };
const digest = (day: number, hour: number, minutes = 60) => {
  const start = new Date(2026, 5, day, hour).getTime();
  return { id: `${day}-${hour}`, title: "Write", startedAt: new Date(start).toISOString(), completedAt: new Date(start + minutes * MIN).toISOString(), plannedMin: minutes, focusedMin: minutes, summary: "" };
};
const save = (list: object[], ws?: string) => host.store(ws).set("focus.digests", list);
// Tuesdays 2, 9, 16 and 23 June from 9 to 11, and two blocks elsewhere.
const enough = () => [...[2, 9, 16, 23].flatMap((d) => [digest(d, 9), digest(d, 10)]), digest(4, 15), digest(11, 20)];
const hour = (h: number) => new Date(2024, 0, 1, h).toLocaleTimeString([], new Intl.DateTimeFormat([], { hour: "numeric" }).resolvedOptions().hour12 ? { hour: "numeric" } : { hour: "2-digit", minute: "2-digit" });

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); host.reset(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("off: reads nothing more and shows nothing", async () => {
  save(enough());
  await mount();
  expect(host.callsTo(READ)).toEqual([]);
  expect(section()).toBeNull();
});

it("says when most focus was, draws it, and gives the same numbers in tables", async () => {
  host.state.settings = { [LAB]: true };
  save(enough());
  await mount();
  expect(host.callsTo(READ).map((c) => c.input)).toEqual([{ sinceDays: 60, limit: 100, expectedWorkspace: "local:one" }]);
  const tuesday = new Date(2026, 5, 2).toLocaleDateString([], { weekday: "long" });
  expect(section()?.querySelector(".hours-say")?.textContent).toBe(`Most of your focus was between ${hour(9)} and ${hour(11)}. The day with the most was ${tuesday}.`);
  expect(section()?.textContent).toContain("From 10 finished blocks in the last 60 days.");
  expect(section()?.querySelectorAll(".by-hour .hours-col")).toHaveLength(24);
  expect(section()?.querySelectorAll(".by-hour .hours-bar[data-lead]")).toHaveLength(2);
  expect(section()?.querySelectorAll(".by-day .hours-bar[data-lead]")).toHaveLength(1);
  expect([...(section()?.querySelectorAll(".hours-chart") ?? [])].every((c) => c.getAttribute("aria-hidden") === "true")).toBe(true);
  expect(section()?.querySelector(".hours-chart button, .hours-chart a, .hours-chart [tabindex]")).toBeNull();
  const show = [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Show the numbers"));
  expect(show?.getAttribute("aria-expanded")).toBe("false");
  await press("Show the numbers");
  const rows = [...(section()?.querySelectorAll(".hours-table tbody tr") ?? [])].map((r) => [...r.children].map((c) => c.textContent));
  expect(rows[0]).toEqual([`${hour(9)} to ${hour(10)}`, "4 h"]);
  expect(rows).toContainEqual([tuesday, "8 h"]);
});

it("says how many more blocks it needs, and counts one that just finished", async () => {
  host.state.settings = { [LAB]: true };
  save(enough().slice(0, 7));
  await mount();
  expect(section()?.textContent).toContain("This needs 8 finished blocks on 4 different days. 1 more to go.");
  await press("Start 60m focus");
  expect(section()).toBeNull();
  vi.setSystemTime(NOW.getTime() + 20 * MIN);
  await press("Finish early");
  expect(section()?.querySelector(".hours-say")).toBeTruthy();
});

it("reads again only when the recent blocks changed", async () => {
  host.state.settings = { [LAB]: true };
  save(enough());
  await mount();
  await act(async () => host.emit("visibility", true)); await flush();
  expect(host.callsTo(READ)).toHaveLength(1);
  save([...enough(), digest(24, 9)]);
  await act(async () => host.emit("storage.changed", { appId: "dev.mini.focus", workspace: "local:one", key: "focus.digests" })); await flush();
  expect(host.callsTo(READ)).toHaveLength(2);
  expect(section()?.textContent).toContain("From 11 finished blocks");
});

it("reads again after a recent block's time is corrected without changing its id", async () => {
  host.state.settings = { [LAB]: true };
  const list = enough();
  save(list);
  await mount();
  await press("Show the numbers");
  const rows = () => [...(section()?.querySelectorAll(".hours-table tbody tr") ?? [])].map((r) => [...r.children].map((c) => c.textContent));
  const tuesday = new Date(2026, 5, 23).toLocaleDateString([], { weekday: "long" });
  expect(rows()).toContainEqual([tuesday, "8 h"]);
  expect(host.callsTo(READ)).toHaveLength(1);

  // Another Focus view corrected the already-finished block, retaining its id (no timer or edit action here).
  save(list.map((d) => d.id === "23-10" ? { ...d, completedAt: new Date(Date.parse(d.startedAt) + 30 * MIN).toISOString(), focusedMin: 30 } : d));
  await act(async () => host.emit("storage.changed", { appId: "dev.mini.focus", workspace: "local:one", key: "focus.digests" })); await flush();
  expect(host.callsTo(READ)).toHaveLength(2);
  expect(rows()).toContainEqual([tuesday, "7 h 30 min"]);
  expect(rows()).toContainEqual([`${hour(10)} to ${hour(11)}`, "3 h 30 min"]);
  await act(async () => host.emit("visibility", true)); await flush();
  expect(host.callsTo(READ)).toHaveLength(2);
});

it("says the true range when there are more blocks than one read answers", async () => {
  host.state.settings = { [LAB]: true };
  save(Array.from({ length: 120 }, (_, i) => digest(1 + Math.floor(i / 6), 8 + (i % 6))));
  await mount();
  const since = new Date(2026, 5, 4).toLocaleDateString([], { month: "short", day: "numeric" });
  expect(section()?.textContent).toContain(`From your latest 100 finished blocks, since ${since}.`);
});

it("says a failed read in one line and tries again", async () => {
  host.state.settings = { [LAB]: true };
  save(enough());
  const call = host.mini.call;
  const spy = vi.spyOn(host.mini, "call").mockImplementation((name, input) => (name === READ ? Promise.reject(new Error("no")) : call(name, input)));
  await mount();
  expect(section()?.textContent).toContain("Your finished blocks could not be read.");
  spy.mockRestore();
  await press("Try again");
  expect(section()?.querySelector(".hours-say")).toBeTruthy();
});

it("follows the workspace, and goes at once when switched off", async () => {
  host.state.settings = { [LAB]: true };
  save(enough());
  await mount();
  await act(async () => host.setContext({ workspace: "local:two" })); await flush();
  expect(section()?.textContent).toContain("8 more to go, on at least 4 more days.");
  await act(async () => host.setLab(LAB, false));
  expect(section()).toBeNull();
});
