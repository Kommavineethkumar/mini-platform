// @vitest-environment happy-dom
// AsideTime: what it says of Schedule's answer, where a press goes, and that it is not there when Schedule does not offer it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AsideTime, readAside, type AsideHost } from "./asideTime";

const root = document.body.appendChild(document.createElement("div"));
const NOW = new Date(2024, 1, 5, 7).getTime();
const TRIP = { id: "t1", title: "Tuscany", day: "2024-02-08", open: { view: "main", params: { trip: "t1" } } };
const at = (start: string, end: string, task = "t1") => ({ task, eventId: "e", start, end });
let answer: unknown, seen: ((v: boolean) => void) | undefined;
const host = { app: { id: "dev.mini.trips" }, invoke: vi.fn(async () => answer as { status: string; output?: unknown }), on: vi.fn((_n: "visibility", fn: (v: boolean) => void) => { seen = fn; return () => { seen = undefined; }; }), ui: { openView: vi.fn() } };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const draw = async (h: AsideHost = host, date = TRIP) => { await act(() => render(<AsideTime host={h} date={date} />, root)); await settle(); };
const words = () => root.querySelector("button")?.textContent;
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); answer = { status: "ok", output: { events: [], dates: true } }; });
afterEach(async () => { await act(() => render(null, root)); vi.useRealTimers(); vi.clearAllMocks(); });

it("offers to set time aside, and hands Schedule the date", async () => {
  await draw();
  expect(host.invoke).toHaveBeenCalledWith("schedule.about.list.v1", { app: "dev.mini.trips", tasks: ["t1"] });
  expect(words()).toBe("Set aside time");
  await act(() => root.querySelector("button")?.click());
  expect(host.ui.openView).toHaveBeenCalledWith({ app: "dev.mini.schedule", view: "main", params: { dateFor: { app: "dev.mini.trips", ...TRIP }, at: NOW } });
});

it("says when it is, opens that day, and looks again when the app comes back into sight", async () => {
  answer = { status: "ok", output: { dates: true, events: [at("2024-02-07T14:00", "2024-02-07T15:00"), at("2024-02-06T09:00", "2024-02-06T10:00")] } };
  await draw();
  expect(words()).toMatch(/^Time set aside: Tue, Feb 6, 9:00.*10:00.*, and 1 more$/);
  await act(() => root.querySelector("button")?.click());
  expect(host.ui.openView).toHaveBeenCalledWith({ app: "dev.mini.schedule", view: "main", params: { day: "2024-02-06", at: NOW } });
  answer = { status: "ok", output: { dates: true, events: [] } };
  await act(async () => { seen?.(true); await new Promise((r) => setTimeout(r, 20)); });
  expect(words()).toBe("Set aside time");
});

it.each([["the switch is off", { status: "ok", output: { events: [] } }], ["a rule refuses", { status: "denied" }], ["it would wait for an approval", { status: "pending" }], ["the answer is odd", { status: "ok", output: 7 }]])("shows nothing when %s", async (_why, a) => {
  answer = a;
  await draw();
  expect(root.innerHTML).toBe("");
});

it("shows nothing when Schedule is not there, or the host cannot ask", async () => {
  await draw({ ...host, invoke: () => Promise.reject(new Error("gone")) });
  expect(root.innerHTML).toBe("");
  await act(() => render(null, root));
  await draw({ app: host.app, on: host.on, ui: {} });
  expect(root.innerHTML).toBe("");
});

it("reads only the times of this date that are not over", () => {
  const events = [at("2024-02-05T05:00", "2024-02-05T06:00"), at("2024-02-06T09:00", "2024-02-06T10:00", "t2"), at("nonsense", "2024-02-06T10:00"), at("2024-02-06T10:00", "2024-02-06T09:00"), null];
  expect(readAside({ dates: true, events }, "t1", NOW)).toEqual([]);
  expect(readAside({ dates: "yes", events }, "t1", NOW)).toBeNull();
});
