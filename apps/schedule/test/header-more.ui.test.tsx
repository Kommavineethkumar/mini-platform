// @vitest-environment happy-dom
// The calm header: one More menu for the other apps' sources and shared portfolio milestones, one banner at a time,
// Today only away from this week, and an Up next band only for what is live or about to start.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { askAgain } from "@mini/kit";
import { mini } from "@mini/sdk";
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
    updateSettings: async (patch: Record<string, unknown>) => { mock.settings = { ...mock.settings, ...patch }; return mock.settings; },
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
import { SHOWN_KEY } from "../src/overlays";

const need = <T,>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`Missing ${what}`);
  return v;
};
const host = { id: "me", name: "Rico" };
const ev = (o: Partial<ScheduleEvent>): ScheduleEvent => ({ title: "Event", kind: "meeting", start: at(10), end: at(11), host, attendees: [], ...o });
const portfolioAction = "teamboard.portfolio.schedule.v1";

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
  askAgain(mini);
  mock.room.mockReset();
  mock.call.mockReset();
  mock.cap.mockReset();
  mock.cap.mockImplementation(async () => ({}));
  mock.settings = {};
  mock.org = undefined;
});

const buttons = () => [...root.querySelectorAll("button")];
const button = (text: string) => buttons().find((b) => b.textContent?.trim() === text);
const moreButton = () => root.querySelector<HTMLButtonElement>('header button[aria-label="More"]');
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const menuRow = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')]
  .find((b) => { const t = b.textContent?.trim() ?? ""; return t === text || t.startsWith(`${text},`); });
const openMore = async () => {
  if (!menu()) await act(() => need(moreButton(), "More").click());
  await vi.waitFor(() => expect(menu()).toBeTruthy());
};
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
};

it("keeps only the reminder, calendar files and the way to the Agent in More when no other app is installed in a personal workspace", async () => {
  mock.kind = "personal";
  await start();
  await act(async () => {});
  await openMore();
  expect([...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((b) => b.textContent?.trim())).toEqual(["Remind me 5 minutes before", "View options", "Import a calendar file", "Paste a plan…", "Ask the Agent to plan my day"]);
  expect(root.querySelector(".more-dot")).toBeNull();
  expect(root.querySelector(".show-row")).toBeNull();
});

it("turns reminders before events on from More, and off again", async () => {
  mock.kind = "personal";
  await start();
  const row = () => need(menuRow("Remind me 5 minutes before"), "Remind me");
  await openMore();
  expect(row().getAttribute("aria-current")).toBeNull();
  await act(async () => row().click());
  expect(mock.settings).toEqual({ meetingReminders: true });
  await vi.waitFor(() => expect(mock.call).toHaveBeenCalledWith("schedule.reminder.sync.v1", {}));
  await openMore();
  expect(row().getAttribute("aria-current")).toBe("true");
  await act(async () => row().click());
  expect(mock.settings).toEqual({ meetingReminders: false });
});

it("lists the installed apps' sources in More, remembers a change, and returns focus to More", async () => {
  mock.installed = [{ id: "dev.mini.teamboard" }, { id: "dev.mini.focus" }];
  mock.call.mockImplementation(async (action: string) => action === "teamboard.tasks.list.v1" ? { tasks: [] }
    : action === "focus.digest.list.v1" ? { digests: [] } : {});
  await start();
  await vi.waitFor(() => expect(moreButton()).toBeTruthy());
  expect(root.querySelector(".show-row")).toBeNull();
  expect(moreButton()?.getAttribute("aria-haspopup")).toBe("menu");
  await openMore();
  expect(moreButton()?.getAttribute("aria-expanded")).toBe("true");
  expect(menuRow("Tasks due")?.getAttribute("aria-current")).toBe("true");
  expect(menuRow("Focus sessions")?.getAttribute("aria-current")).toBe("true");
  expect(menuRow("Capital hours")).toBeUndefined();
  await act(() => need(menuRow("Focus sessions"), "Focus sessions").click());
  expect(menu()).toBeNull();
  expect(document.activeElement).toBe(moreButton());
  expect(mock.cap).toHaveBeenCalledWith("storage.kv", "set", { key: SHOWN_KEY, value: expect.objectContaining({ board: true, focus: false }) });
  await openMore();
  expect(menuRow("Focus sessions")?.getAttribute("aria-current")).toBeNull();
  expect(menuRow("Tasks due")?.getAttribute("aria-current")).toBe("true");
});

it("marks More with a dot when Board is unavailable and retries it once from the menu", async () => {
  mock.installed = [{ id: "dev.mini.teamboard" }];
  const read = vi.fn().mockRejectedValueOnce(new Error("Board did not answer")).mockResolvedValue({ tasks: [] });
  mock.call.mockImplementation(async (action: string) => action === "teamboard.tasks.list.v1" ? read() : {});
  await start();
  await vi.waitFor(() => expect(root.querySelector(".more-dot")).toBeTruthy());
  expect(moreButton()?.title).toContain("not available here");
  await openMore();
  expect(menuRow("Tasks due")?.textContent).toContain("Not available here");
  await act(async () => need(menuRow("Retry Tasks due"), "Retry Tasks due").click());
  expect(read).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(root.querySelector(".more-dot")).toBeNull());
});

it("offers shared portfolio milestones from More in a team week, hides them with ✕, and tells same-named portfolios apart", async () => {
  mock.org = "org_fixture";
  mock.kind = "project";
  mock.call.mockImplementation(async (action: string, input: { portfolioId?: string }) => action === portfolioAction && !input?.portfolioId
    ? { kind: "choices", portfolios: [{ id: "pf_desktop", name: "Release" }, { id: "pf_portal", name: "Release" }] } : {});
  await start();
  await vi.waitFor(() => expect(moreButton()).toBeTruthy());
  await openMore();
  const row = need(menuRow("Shared portfolio milestones"), "Shared portfolio milestones");
  expect(row.getAttribute("aria-current")).toBeNull();
  await act(async () => row.click());
  const picker = () => root.querySelector<HTMLSelectElement>('select[aria-label="Shared milestones portfolio"]');
  await vi.waitFor(() => expect(picker()).toBeTruthy());
  expect([...need(picker(), "picker").options].map((o) => o.textContent)).toEqual(["Choose a portfolio", "Release (1)", "Release (2)"]);
  expect(root.textContent).not.toContain("pf_desktop");
  await openMore();
  expect(menuRow("Shared portfolio milestones")?.getAttribute("aria-current")).toBe("true");
  await act(() => need(moreButton(), "More").click());
  await act(async () => need(root.querySelector<HTMLButtonElement>('button[aria-label="Hide shared portfolio milestones"]'), "✕").click());
  expect(root.querySelector(".portfolio-schedule")).toBeNull();
  await act(() => need(button("Day"), "Day").click());
  // Away from the week there are no milestones to offer: More keeps only what still applies.
  await openMore();
  expect(menuRow("Shared portfolio milestones")).toBeUndefined();
  expect(menuRow("Import a calendar file")).toBeTruthy();
});

it("shows Today only away from the current week", async () => {
  await start();
  expect(button("Today")).toBeUndefined();
  await act(() => need(root.querySelector<HTMLButtonElement>('button[aria-label="Next week"]'), "Next week").click());
  expect(button("Today")).toBeTruthy();
  await act(() => need(button("Today"), "Today").click());
  expect(button("Today")).toBeUndefined();
});

it("shows one banner at a time and steps to the next with its “more” button", async () => {
  mock.settings = { meetingReminders: true };
  mock.room.mockImplementation(async (name: string) => name === PRIVATE_ROOM
    ? Promise.reject(new Error("The device store is locked."))
    : { scope: { key: "first", kind: "workspace", label: { workspace: "team:first" }, self: host }, status: "connected", close: vi.fn(), subscribe: () => () => {}, get: () => undefined, update: vi.fn() });
  mock.call.mockImplementation(async (action: string) => action === "schedule.reminder.sync.v1" ? { problem: "Reminders could not be turned on." } : {});
  await start();
  await vi.waitFor(() => expect(root.querySelector(".notice .banner-more")).toBeTruthy());
  expect(root.querySelectorAll(".notice")).toHaveLength(1);
  expect(root.querySelector(".notice")?.textContent).toContain("Your Only me events could not be opened");
  expect(root.querySelector(".notice .banner-more")?.textContent).toBe("1 more");
  await act(() => need(root.querySelector<HTMLButtonElement>(".notice .banner-more"), "1 more").click());
  expect(root.querySelectorAll(".notice")).toHaveLength(1);
  expect(root.querySelector(".notice")?.textContent).toContain("Reminders could not be turned on.");
  expect(document.activeElement).toBe(root.querySelector(".notice .banner-more"));
});

it("shows Up next only for what is live or starts soon, and never in Agenda", async () => {
  mock.shared = [{ id: "later", seq: 1, value: ev({ title: "Planning", start: at(11, 30), end: at(12) }) }];
  await start();
  await vi.waitFor(() => expect(root.textContent).toContain("Planning"));
  expect(root.querySelector(".next")).toBeNull();
  await act(() => render(null, root));
  mock.shared = [{ id: "soon", seq: 1, value: ev({ title: "Standup", start: at(9, 35), end: at(9, 50) }) }];
  await start();
  await vi.waitFor(() => expect(root.querySelectorAll(".next .card")).toHaveLength(1));
  const foot = need(root.querySelector(".next .card-foot"), "card foot");
  expect(foot.textContent).toContain("Starts in 5 min");
  expect(foot.textContent).not.toContain("Meeting");
  await act(() => need(button("Agenda"), "Agenda").click());
  expect(root.querySelector(".next")).toBeNull();
});

it("moves to Search when / is pressed and shows the / key while Search is empty", async () => {
  await start();
  const search = need(root.querySelector<HTMLInputElement>('input[aria-label="Search events"]'), "Search");
  expect(root.querySelector(".bar-search .kbd")?.textContent).toBe("/");
  await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "/", cancelable: true })); });
  expect(document.activeElement).toBe(search);
});

it("steps weeks with the arrow keys and comes back with T", async () => {
  await start();
  const press = (key: string) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true })); });
  await press("ArrowRight");
  expect(button("Today")).toBeTruthy();
  await press("t");
  expect(button("Today")).toBeUndefined();
  await press("ArrowLeft");
  expect(button("Today")).toBeTruthy();
});

it("shows each event's length in Agenda and counts down to the next one only", async () => {
  mock.shared = [
    { id: "plan", seq: 1, value: ev({ title: "Planning", start: at(11, 30), end: at(12) }) },
    { id: "review", seq: 2, value: ev({ title: "Review", start: at(14), end: at(15, 30) }) },
  ];
  await start();
  await act(() => need(button("Agenda"), "Agenda").click());
  await vi.waitFor(() => expect(root.querySelectorAll(".agenda .row-len")).toHaveLength(2));
  expect([...root.querySelectorAll(".agenda .row-len")].map((e) => e.textContent)).toEqual(["30 min", "1 hr 30 min"]);
  expect(root.querySelector(".agenda")?.textContent).toContain("In 2 hr");
  expect(root.querySelector(".agenda")?.textContent).not.toContain("In 4 hr");
  // 9:30 to 6 PM is 8 hr 30 min; the two events take 2 hours of it.
  expect(root.querySelector(".agenda-free")?.textContent).toMatch(/^6 hr 30 min free until /);
});

it("says how much of a live event is left in Up next", async () => {
  mock.shared = [{ id: "now", seq: 1, value: ev({ title: "Standup", start: at(9), end: at(9, 50) }) }];
  await start();
  await vi.waitFor(() => expect(root.querySelectorAll(".next .card")).toHaveLength(1));
  expect(root.querySelector(".next .card-foot")?.textContent).toContain("Live now · 20 min left");
});

it("folds the rows about your own time under one name once the menu is long", async () => {
  mock.org = "org_fixture";
  mock.kind = "project";
  mock.shared = [{ id: "e1", value: ev({}), seq: 1 }];
  await start();
  await openMore();
  // Short enough: every row in one list.
  expect(menuRow("Your time")).toBeUndefined();
  expect(menuRow("Share when I’m busy")).toBeTruthy();
  await act(() => render(null, root));

  mock.installed = [{ id: "dev.mini.teamboard" }, { id: "dev.mini.focus" }];
  mock.settings = { labsShareFree: true, labsWorkHours: true, labsAppDates: true, labsRepeatWeek: true, labsWeekWent: true, labsCatchUp: true, labsNextSteps: true, labsFitTasks: true, labsRestOfDay: true, labsMeetingTalk: true };
  await start();
  await openMore();
  const group = need(menuRow("Your time"), "Your time");
  expect(group.getAttribute("aria-expanded")).toBe("false");
  expect(menuRow("Copy my free times")).toBeUndefined();
  await act(() => group.click());
  expect(menuRow("Copy my free times")).toBeTruthy();
});
