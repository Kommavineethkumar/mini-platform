// @vitest-environment happy-dom
// The year view: every day of twelve months with how much is on it in words, one of them picked with its events beside.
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
const pressKey = (key: string, el: Element = document.activeElement ?? document.body) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const cell = (key: string) => need(root.querySelector<HTMLButtonElement>(`.year-day[data-day="${key}"]`), key);
const press = (el: HTMLElement) => act(async () => { el.dispatchEvent(new Event("pointerdown", { bubbles: true })); el.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
const day = (d: number, m = 2) => new Date(2024, m - 1, d).getTime(), H = 3_600_000;
const openYear = async () => { await start(); await act(() => need(button("Year"), "Year").click()); };
const title = () => root.querySelector("h1.range")?.textContent;
const listed = () => [...root.querySelectorAll(".year-picked .year-ev .t")].map((t) => t.textContent);

it("says how much is on each day, marks today, and lists the picked day", async () => {
  mock.shared = [
    { id: "a", seq: 1, value: ev({ title: "Planning" }) },
    ...[9, 10, 11, 12].map((h) => ({ id: `h${h}`, seq: 1, value: ev({ title: `At ${h}`, start: day(14) + h * H, end: day(14) + (h + 1) * H }) })),
    { id: "t", seq: 1, value: ev({ title: "Lisbon trip", start: day(1, 7), end: day(4, 7) }) },
  ];
  await openYear();
  expect(title()).toBe("2024");
  expect(root.querySelectorAll("button.year-day")).toHaveLength(366);
  expect(cell("2024-02-05").getAttribute("aria-current")).toBe("date");
  expect(cell("2024-02-05").getAttribute("aria-label")).toContain("today, light, 1 event");
  expect(cell("2024-02-14").getAttribute("aria-label")).toContain("busy, 4 events");
  expect(cell("2024-07-02").getAttribute("aria-label")).toContain("all day: Lisbon trip");
  expect(cell("2024-07-02").querySelector("i.whole.on.goes")).toBeTruthy();
  expect(cell("2024-03-01").getAttribute("aria-label")).toContain("nothing planned");
  expect(listed()).toEqual(["Planning"]);
  // One day is the way in from the keyboard.
  expect(root.querySelectorAll('.year-months .year-day[tabindex="0"]')).toHaveLength(1);
  // The first press picks a day, the next one opens it.
  await press(cell("2024-02-14"));
  expect(listed()).toEqual(["At 9", "At 10", "At 11", "At 12"]);
  await press(cell("2024-02-14"));
  expect(button("Day")?.getAttribute("aria-selected")).toBe("true");
});

it("goes by day and by year with the keys, and opens a month", async () => {
  mock.shared = [{ id: "a", seq: 1, value: ev({ title: "Planning" }) }];
  await start();
  await pressKey("y", document.body);
  expect(button("Year")?.getAttribute("aria-selected")).toBe("true");
  cell("2024-02-05").focus();
  await pressKey("ArrowDown");
  expect((document.activeElement as HTMLElement).dataset.day).toBe("2024-02-12");
  await act(() => need(root.querySelector<HTMLElement>('[aria-label="Next year"]'), "Next year").click());
  expect(title()).toBe("2025");
  expect(need(button("Today"), "Today")).toBeTruthy();
  await act(() => need(button("Today"), "Today").click());
  expect(title()).toBe("2024");
  await act(() => need(root.querySelector<HTMLElement>('[aria-label^="Open March 2024"]'), "March").click());
  expect(title()).toBe("March 2024");
});

it("shades only what a search finds, and Enter goes to it", async () => {
  mock.shared = [{ id: "a", seq: 1, value: ev({ title: "Planning" }) }, { id: "b", seq: 1, value: ev({ title: "Dentist", start: day(9, 5) + 9 * H, end: day(9, 5) + 10 * H }) }];
  await openYear();
  const box = need(root.querySelector<HTMLInputElement>('[aria-label="Search events"]'), "search");
  await act(async () => { box.value = "dentist"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  expect([...root.querySelectorAll<HTMLElement>('button.year-day:not([data-level="0"])')].map((c) => c.dataset.day)).toEqual(["2024-05-09"]);
  expect(root.querySelector(".year-sum")?.textContent).toBe("“dentist” matches on 1 day in 2024.");
  await pressKey("Enter", box);
  expect(listed()).toEqual(["Dentist"]);
});
