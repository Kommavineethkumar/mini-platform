// @vitest-environment happy-dom
// The month view: each day's events in a grid of weeks, and a press on a day opens it. Week stays where Schedule starts.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ScheduleEvent } from "../src/model";

// Monday 5 February 2024, 9:30 in the morning.
const at = (hour: number, minute = 0) => new Date(2024, 1, 5, hour, minute).getTime();

const mock = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  org: undefined as string | undefined,
  kind: "workspace",
  room: vi.fn(),
  call: vi.fn(),
  cap: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({})),
  installed: [] as { id: string }[],
  shared: [] as { id: string; value: unknown; seq: number }[],
}));
vi.mock("@mini/sdk", async (load) => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: {
    get context() { return { account: "fixture", org: mock.org, workspace: "team:first", project: "first" }; },
    get visible() { return true; },
    onActive: (fn: (active: boolean) => void) => { fn(true); return () => {}; },
    get settings() { return mock.settings; },
    on: () => () => {},
    collab: { room: mock.room, onScope: () => () => {} },
    ui: { setTitle: () => {}, openView: vi.fn() },
    activeInterval: (fn: () => void, _ms: number, o?: { immediate?: boolean }) => { if (o?.immediate) fn(); return () => {}; },
    cap: mock.cap,
    call: mock.call,
    request: async () => mock.installed,
  },
}));
vi.mock("@mini/kit", async (load) => ({
  ...await load<typeof import("@mini/kit")>(),
  useCollabRoom: (room: { scope?: { key: string } } | null) => ({
    entries: room?.scope?.key === "private" ? [] : room ? mock.shared : [],
    peers: [], readOnly: false, status: "connected",
  }),
  CollabStatusPill: () => null,
}));
import { App } from "../src/App";
import { PRIVATE_ROOM } from "../src/model";

const need = <T,>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`Missing ${what}`);
  return v;
};
const host = { id: "me", name: "Rico" };
const ev = (o: Partial<ScheduleEvent>): ScheduleEvent => ({ title: "Event", kind: "meeting", start: at(10), end: at(11), host, attendees: [], ...o });

let root: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(9, 30));
  root = document.createElement("div");
  document.body.append(root);
  mock.shared = [];
  mock.installed = [];
  mock.kind = "workspace";
  mock.room.mockImplementation(async (name: string) => name === PRIVATE_ROOM
    ? { scope: { key: "private", kind: "personal", label: { workspace: "Me" } }, status: "connected", close: vi.fn(), subscribe: () => () => {}, get: () => undefined, update: vi.fn() }
    : { scope: { key: "first", kind: mock.kind, label: { workspace: "team:first", project: "first" }, self: host }, status: "connected", close: vi.fn(), subscribe: () => () => {}, get: () => undefined, update: vi.fn() });
  mock.call.mockImplementation(async () => ({}));
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  vi.useRealTimers();
  mock.room.mockReset();
  mock.call.mockReset();
  mock.cap.mockReset();
  mock.cap.mockImplementation(async () => ({}));
  mock.settings = {};
  mock.org = undefined;
});

const buttons = () => [...root.querySelectorAll("button")];
const button = (text: string) => buttons().find((b) => b.textContent?.trim() === text);
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
};


it("starts on the week and offers the month as one more view", async () => {
  await start();
  expect(need(button("Week"), "Week").getAttribute("aria-selected")).toBe("true");
  expect(root.querySelector(".month")).toBeNull();
  expect(need(button("Month"), "Month")).toBeTruthy();
});

it("month view shows each day's events and opens a day", async () => {
  mock.shared = [
    { id: "a", seq: 1, value: ev({ title: "Planning", start: at(11, 30), end: at(12) }) },
    { id: "b", seq: 1, value: ev({ title: "Rent", start: new Date(2024, 0, 31, 9).getTime(), end: new Date(2024, 0, 31, 10).getTime(), repeat: "monthly" }) },
    { id: "c", seq: 1, value: ev({ title: "Retro", start: new Date(2024, 1, 20, 15).getTime(), end: new Date(2024, 1, 20, 16).getTime() }) },
    ...["One", "Two", "Three", "Four", "Five"].map((title, i) => ({ id: `m${i}`, seq: 1, value: ev({ title, start: new Date(2024, 1, 14, 9 + i).getTime(), end: new Date(2024, 1, 14, 10 + i).getTime() }) })),
  ];
  await start();
  await act(() => need(button("Month"), "Month").click());
  const month = need(root.querySelector(".month"), "month grid");
  expect(root.querySelector("h1.range")?.textContent).toBe(new Date(2024, 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" }));
  const cell = (key: string) => need(month.querySelector<HTMLElement>(`[data-day="${key}"]`), key);
  const titles = (key: string) => [...cell(key).querySelectorAll(".month-ev .t")].map((n) => n.textContent);
  expect(month.querySelectorAll("[data-day]")).toHaveLength(35);
  expect(titles("2024-02-05")).toEqual(["Planning"]);
  expect(titles("2024-02-20")).toEqual(["Retro"]);
  // The monthly series started on 31 January falls on the last day of February, and on its own day in the week before.
  expect(titles("2024-02-29")).toEqual(["Rent"]);
  expect(titles("2024-01-31")).toEqual(["Rent"]);
  expect(titles("2024-02-06")).toEqual([]);
  // A full day shows its first events and says how many more there are.
  expect(titles("2024-02-14")).toEqual(["One", "Two", "Three"]);
  expect(cell("2024-02-14").querySelector(".month-more")?.textContent).toBe("2 more");
  expect(cell("2024-02-05").classList.contains("today")).toBe(true);
  expect(cell("2024-01-31").classList.contains("out")).toBe(true);
  expect(need(cell("2024-02-14").querySelector<HTMLButtonElement>(".month-open"), "open").getAttribute("aria-label")).toContain("5 events");

  await act(() => need(cell("2024-02-14").querySelector<HTMLButtonElement>(".month-more"), "more").click());
  expect(root.querySelector(".month")).toBeNull();
  expect(root.querySelector("h1.range")?.textContent).toBe(new Date(2024, 1, 14).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }));
  for (const title of ["One", "Two", "Three", "Four", "Five"]) expect(root.textContent).toContain(title);
});

it("steps a month at a time, offers Today away from this month, and opens a day from its number", async () => {
  await start();
  await act(() => need(button("Month"), "Month").click());
  expect(button("Today")).toBeUndefined();
  await act(() => need(root.querySelector<HTMLButtonElement>('button[aria-label="Next month"]'), "Next month").click());
  expect(root.querySelector("h1.range")?.textContent).toBe(new Date(2024, 2, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" }));
  expect(root.querySelector('[data-day="2024-03-31"]')).toBeTruthy();
  expect(button("Today")).toBeTruthy();
  await act(() => need(root.querySelector<HTMLButtonElement>('[data-day="2024-03-12"] .month-open'), "12 March").click());
  expect(root.querySelector(".month")).toBeNull();
  expect(root.querySelector("h1.range")?.textContent).toContain("12");
  expect(root.querySelector('button[aria-label="Next day"]')).toBeTruthy();
});

it("opens an event from its day in the month", async () => {
  const entry = { id: "a", seq: 1, value: ev({ title: "Planning", start: at(11, 30), end: at(12) }) };
  mock.shared = [entry];
  mock.room.mockImplementation(async (name: string) => name === PRIVATE_ROOM
    ? { scope: { key: "private", kind: "personal", label: { workspace: "Me" } }, status: "connected", close: vi.fn(), subscribe: () => () => {}, update: vi.fn(), get: () => undefined }
    : { scope: { key: "first", kind: mock.kind, label: { workspace: "team:first", project: "first" }, self: host }, status: "connected", close: vi.fn(), subscribe: () => () => {}, update: vi.fn(), get: (id: string) => (id === "a" ? entry : undefined), capabilities: { canRead: true } });
  await start();
  await act(() => need(button("Month"), "Month").click());
  await act(() => need(root.querySelector<HTMLButtonElement>('[data-day="2024-02-05"] .month-ev'), "event").click());
  await vi.waitFor(() => expect(document.querySelector<HTMLInputElement>('input[placeholder="What is it?"]')?.value).toBe("Planning"));
});

it("starts a new event on the day whose open room is pressed, and not where nothing can be added", async () => {
  const retro = { id: "c", seq: 1, value: ev({ title: "Retro", start: new Date(2024, 1, 20, 15).getTime(), end: new Date(2024, 1, 20, 16).getTime() }) };
  mock.shared = [retro];
  const plain = mock.room.getMockImplementation();
  mock.room.mockImplementation(async (name: string) => ({ ...await plain?.(name), get: (id: string) => (id === "c" ? retro : undefined) }));
  await start();
  await act(() => need(button("Month"), "Month").click());
  const cell = (key: string) => need(root.querySelector<HTMLElement>(`[data-day="${key}"]`), key);
  // An event in the day opens itself.
  await act(() => need(cell("2024-02-20").querySelector<HTMLElement>(".month-ev"), "event").click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Edit event");
  await act(() => need(button("Cancel"), "Cancel").click());
  await act(() => cell("2024-02-20").click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("New event");
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] input[type="date"]')?.value).toBe("2024-02-20");
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] input[type="time"]')?.value).toBe("09:00");
});
