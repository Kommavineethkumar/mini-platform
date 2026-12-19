// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Occurrence, ScheduleEvent } from "../src/model";

// Monday 5 February 2024, 9:30 in the morning.
const at = (hour: number, minute = 0) => new Date(2024, 1, 5, hour, minute).getTime();

const mock = vi.hoisted(() => ({
  settings: { labsRiver: true } as Record<string, unknown>,
  onSettings: undefined as ((s: Record<string, unknown>) => void) | undefined,
  onScope: undefined as ((s: { key: string; kind: string }) => void) | undefined,
  account: "fixture",
  org: undefined as string | undefined,
  workspace: "team:first",
  scopeKey: "first",
  room: vi.fn(),
  call: vi.fn(),
  refreshOverlays: undefined as (() => void) | undefined,
  installed: [{ id: "dev.mini.teamboard" }],
  inventoryError: undefined as Error | undefined,
  setTitle: vi.fn(),
  openView: vi.fn(),
  cap: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({})),
  shared: [] as { id: string; value: unknown; seq: number }[],
  mine: [] as { id: string; value: unknown; seq: number }[],
}));
vi.mock("@mini/sdk", async (load) => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: {
    get context() { return { account: mock.account, org: mock.org, workspace: mock.workspace, project: mock.scopeKey }; },
    get visible() { return true; },
    onActive: (fn: (active: boolean) => void) => { fn(true); return () => {}; },
    get settings() { return mock.settings; },
    on: (name: string, cb: (s: Record<string, unknown>) => void) => {
      if (name !== "settings") return () => {};
      mock.onSettings = cb;
      return () => { mock.onSettings = undefined; };
    },
    collab: { room: mock.room, onScope: (fn: typeof mock.onScope) => { mock.onScope = fn; return () => { mock.onScope = undefined; }; } },
    ui: { setTitle: mock.setTitle, openView: mock.openView },
    activeInterval: (fn: () => void, ms: number, o?: { immediate?: boolean }) => {
      if (ms === 5 * 60_000) mock.refreshOverlays = fn;
      if (o?.immediate) fn();
      return () => {};
    },
    cap: mock.cap,
    call: mock.call,
    request: async () => { if (mock.inventoryError) throw mock.inventoryError; return mock.installed; },
  },
}));
vi.mock("@mini/kit", async (load) => ({
  ...await load<typeof import("@mini/kit")>(),
  useCollabRoom: (room: { scope?: { key: string } } | null) => ({
    entries: room?.scope?.key === "private" ? mock.mine : room ? mock.shared : [],
    peers: [], readOnly: false, status: "connected",
  }),
  CollabStatusPill: () => null,
}));
import { App } from "../src/App";
import { MiniApiError } from "@mini/sdk";
import { River } from "../src/RiverView";
import { PRIVATE_ROOM } from "../src/model";
import { LAYOUT_KEY, PLANNED_NOTE } from "../src/river";

/** Draw the app as if in a pane this wide, for the rest of one test. */
function frameWidth(px: number): () => void {
  const was = Object.getOwnPropertyDescriptor(window, "innerWidth");
  Object.defineProperty(window, "innerWidth", { configurable: true, get: () => px });
  window.dispatchEvent(new Event("resize"));
  return () => {
    if (was) Object.defineProperty(window, "innerWidth", was); else delete (window as { innerWidth?: number }).innerWidth;
    window.dispatchEvent(new Event("resize"));
  };
}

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
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  vi.useRealTimers();
  mock.room.mockReset();
  mock.call.mockReset();
  mock.setTitle.mockClear();
  mock.openView.mockReset();
  mock.refreshOverlays = undefined;
  mock.account = "fixture";
  mock.org = undefined;
  mock.workspace = "team:first";
  mock.scopeKey = "first";
  mock.installed = [{ id: "dev.mini.teamboard" }];
  mock.inventoryError = undefined;
  mock.cap.mockReset();
  mock.cap.mockImplementation(async () => ({}));
  mock.settings = { labsRiver: true };
});

/** The event name Preact listens on for `on<Name>`: lower case where the element knows the handler, as it is as written otherwise. */
const evName = (el: Element, name: string) => (`on${name.toLowerCase()}` in el ? name.toLowerCase() : name);
const buttons = () => [...root.querySelectorAll("button")];
const button = (text: string) => buttons().find((b) => b.textContent?.trim() === text);
const buttonStarting = (text: string) => buttons().find((b) => b.textContent?.trim().startsWith(text));
/** The header's More menu holds the other apps' sources, Retry Tasks due and Shared portfolio milestones. It portals out of the root. */
const moreButton = () => root.querySelector<HTMLButtonElement>('header button[aria-label="More"]');
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
/** A row of the open menu by its words; a row's second line follows after ", " (`sub`). */
const menuRow = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')]
  .find((b) => { const t = b.textContent?.trim() ?? ""; return t === text || t.startsWith(`${text},`); });
const openMore = async () => {
  if (!menu()) await act(() => need(moreButton(), "More").click());
  await vi.waitFor(() => expect(menu()).toBeTruthy());
};
const closeMore = async () => { if (menu()) await act(() => need(moreButton(), "More").click()); };
const pressRow = async (text: string) => { await openMore(); await act(() => need(menuRow(text), text).click()); };

describe("the River in Schedule", () => {
  const sharedUpdate = vi.fn(async () => ({ seq: 1 }));
  const sharedRemove = vi.fn(async () => {});
  const mineUpdate = vi.fn(async (id: string, value: unknown) => { mock.mine.push({ id, value, seq: 7 }); return { id, value, seq: 7 }; });
  const mineRemove = vi.fn(async () => {});
  const mineGet = vi.fn((id: string) => mock.mine.find((e) => e.id === id));

  beforeEach(() => {
    mock.shared = [
      { id: "standup", seq: 1, value: ev({ title: "Standup", start: at(9), end: at(9, 15) }) },
      { id: "review", seq: 1, value: ev({ title: "Design review", kind: "review", start: at(10, 15), end: at(11), attendees: [{ id: "u2", name: "Ama" }] }) },
      { id: "oneone", seq: 1, value: ev({ title: "1:1 with Ama", start: at(10, 30), end: at(11, 15), attendees: [{ id: "u2", name: "Ama" }] }) },
    ];
    mock.mine = [];
    for (const f of [sharedUpdate, sharedRemove, mineUpdate, mineRemove, mineGet]) f.mockClear();
    mock.room.mockImplementation(async (name: string) => name === PRIVATE_ROOM
      ? { scope: { key: "private", label: { workspace: "Me" }, kind: "personal" }, status: "connected", close: vi.fn(), update: mineUpdate, remove: mineRemove, get: mineGet }
      : { scope: { key: "team", label: { workspace: "Team" }, kind: "workspace", self: host }, status: "connected", close: vi.fn(), update: sharedUpdate, remove: sharedRemove, get: vi.fn() });
    mock.call.mockImplementation(async (action: string) => action === "teamboard.tasks.list.v1"
      ? { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "t1", title: "Write the release notes", due: "2024-02-05", columnId: "todo" }] }
      : Promise.reject(new Error("not here")));
  });

  it("does not call other apps on enabling an overlay after the inventory explicitly denies access", async () => {
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(moreButton()).toBeTruthy());
    await act(() => need(button("River"), "River").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Write the release notes"));
    await pressRow("Tasks due");
    mock.inventoryError = new MiniApiError("capability_not_declared", "The app cannot list other apps", 403);
    mock.call.mockClear();
    await pressRow("Tasks due");
    await vi.waitFor(() => expect(root.textContent).toContain("Schedule isn’t allowed to read Board tasks."));
    // More stays for calendar files; the other apps' dates are no longer offered in it.
    await openMore();
    expect(menuRow("Tasks due")).toBeUndefined();
    await act(() => need(moreButton(), "More").click());
    expect(root.textContent).not.toContain("Write the release notes");
    expect(mock.call).not.toHaveBeenCalled();

    mock.inventoryError = undefined;
    await act(async () => need(mock.refreshOverlays, "overlay interval")());
    await vi.waitFor(() => expect(root.textContent).toContain("Write the release notes"));
    await openMore();
    expect(menuRow("Tasks due")).toBeTruthy();
    expect(mock.call).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["poll", "poll", "River"],
    ["poll", "chip", "Week"],
    ["chip", "poll", "River"],
  ] as const)("keeps the latest Tasks due result on %s → %s in %s", async (older, newer, view) => {
    if (view === "Week") mock.installed.push({ id: "dev.mini.focus" });
    const tasks = (title: string) => ({ tasks: [{ id: "t1", title, due: "2024-02-05", columnId: "todo" }] });
    const focus = (title: string) => ({ digests: [{ id: "f1", title, startedAt: new Date(at(8)).toISOString() }] });
    mock.call.mockImplementation(async (action: string) => action === "teamboard.tasks.list.v1"
      ? tasks("Original due task")
      : action === "focus.digest.list.v1" ? focus("Original focus notes") : {});
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(moreButton()).toBeTruthy());
    await act(() => need(button(view), view).click());
    await vi.waitFor(() => expect(root.textContent).toContain("Original due task"));

    let finishOlder!: (value: ReturnType<typeof tasks>) => void;
    const held = new Promise<ReturnType<typeof tasks>>(resolve => { finishOlder = resolve; });
    const readBoard = vi.fn()
      .mockReturnValueOnce(held)
      .mockResolvedValueOnce(tasks("Renamed by teammate"));
    mock.call.mockImplementation(async (action: string) => action === "teamboard.tasks.list.v1"
      ? readBoard()
      : action === "focus.digest.list.v1" ? focus("Refined focus notes") : {});
    const trigger = async (kind: "poll" | "chip") => {
      if (kind === "poll") {
        await act(async () => need(mock.refreshOverlays, "overlay interval")());
      } else {
        // Hide then show: a new Tasks due read should not disturb installed Focus.
        await pressRow("Tasks due");
        await pressRow("Tasks due");
      }
    };
    try {
      await trigger(older);
      await vi.waitFor(() => expect(readBoard).toHaveBeenCalledTimes(1));
      await trigger(newer);
      await vi.waitFor(() => expect(root.textContent).toContain("Renamed by teammate"));
      expect(readBoard).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => {
        finishOlder(tasks("Stale teammate title"));
        // Let the nested gather promises settle before inspecting the next render.
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      });
    }
    expect(root.textContent).not.toContain("Stale teammate title");
    expect(root.textContent).toContain("Renamed by teammate");
    if (view === "Week") expect(root.textContent).toContain("Refined focus notes");
    expect(mock.call.mock.calls.every(([action]) =>
      ["teamboard.tasks.list.v1", "focus.digest.list.v1", "focus.session.status.v1"].includes(action))).toBe(true);
    for (const write of [sharedUpdate, sharedRemove, mineUpdate, mineRemove]) expect(write).not.toHaveBeenCalled();
  });

  const scopedRoom = (name: string) => name === PRIVATE_ROOM
    ? { scope: { key: "private", kind: "personal", label: { workspace: "Me" } }, status: "connected", close: vi.fn(), update: mineUpdate }
    : { scope: { key: mock.scopeKey, kind: "project", label: { workspace: mock.workspace, project: mock.scopeKey }, self: host }, status: "connected", close: vi.fn(), update: sharedUpdate };
  const dueTask = (id: string, title: string) => ({ tasks: [{ id, title, due: "2024-02-05" }] });
  const holdTaskRead = () => {
    let resolve!: (value: ReturnType<typeof dueTask>) => void;
    const promise = new Promise<ReturnType<typeof dueTask>>(finish => { resolve = finish; });
    return { promise, resolve };
  };

  it.each(["Week", "River"])("retries only the unavailable Tasks due source in %s", async view => {
    mock.installed.push({ id: "dev.mini.focus" });
    const held = holdTaskRead();
    const readTasks = vi.fn().mockRejectedValueOnce(new Error("Team Board did not answer")).mockReturnValueOnce(held.promise);
    const focus = { digests: [{ id: "f1", title: "Confirmed Focus notes", startedAt: new Date(at(8)).toISOString() }] };
    mock.call.mockImplementation(async (action: string) => action === "teamboard.tasks.list.v1"
      ? readTasks() : action === "focus.digest.list.v1" ? focus : {});
    try {
      await act(async () => render(<App />, root));
      await vi.waitFor(() => expect(root.querySelector(".more-dot")).toBeTruthy());
      await act(() => need(button(view), view).click());
      if (view === "Week") expect(root.textContent).toContain("Confirmed Focus notes");
      await openMore();
      expect(menuRow("Tasks due")?.textContent).toContain("Not available here");
      const retry = menuRow("Retry Tasks due");
      expect(retry, "the failed read needs a direct retry without changing the shown sources").toBeTruthy();
      await act(() => { retry?.click(); retry?.click(); });
      // A manual read checks the inventory first, just like a background refresh.
      await vi.waitFor(() => expect(readTasks).toHaveBeenCalledTimes(2));
      await openMore();
      expect(menuRow("Retry Tasks due")).toBeUndefined();
      expect(menuRow("Tasks due")?.textContent).toContain("Checking…");
      await closeMore();
      expect(mock.call.mock.calls.filter(([action]) => action === "focus.digest.list.v1")).toHaveLength(1);
      expect(mock.cap.mock.calls.filter(([, op]) => op === "set")).toHaveLength(0);
      await act(async () => { held.resolve(dueTask("recovered", "Current teammate task")); });
      await vi.waitFor(() => expect(root.textContent).toContain("Current teammate task"));
      expect(readTasks).toHaveBeenCalledTimes(2);
      await openMore();
      expect(menuRow("Tasks due")?.textContent).not.toContain("Checking…");
      await closeMore();
      if (view === "Week") expect(root.textContent).toContain("Confirmed Focus notes");
      expect(mock.openView).not.toHaveBeenCalled();
      for (const write of [sharedUpdate, sharedRemove, mineUpdate, mineRemove]) expect(write).not.toHaveBeenCalled();
    } finally { held.resolve(dueTask("recovered", "Current teammate task")); }
  });

  it.each(["Week", "River"])("does not revive hidden Tasks due while reloading in %s", async view => {
    const previous = "Task completed while hidden";
    const current = "New task due today";
    const held = holdTaskRead();
    if (view === "Week") mock.installed.push({ id: "dev.mini.focus" });
    const readTasks = vi.fn().mockResolvedValueOnce(dueTask("old", previous)).mockReturnValueOnce(held.promise);
    const focus = { digests: [{ id: "f1", title: "Unrelated Focus notes", startedAt: new Date(at(8)).toISOString() }] };
    mock.call.mockImplementation(async (action: string) => action === "teamboard.tasks.list.v1"
      ? readTasks() : action === "focus.digest.list.v1" ? focus : {});
    const openCurrent = () => view === "Week" ? button(current)
      : root.querySelector<HTMLButtonElement>(`button[aria-label="Open ${current} in Board"]`);
    try {
      await act(async () => render(<App />, root));
      await vi.waitFor(() => expect(moreButton()).toBeTruthy());
      await act(() => need(button(view), view).click());
      await vi.waitFor(() => expect(root.textContent).toContain(previous));
      await pressRow("Tasks due");
      expect(root.textContent).not.toContain(previous);

      await pressRow("Tasks due");
      await vi.waitFor(() => expect(readTasks).toHaveBeenCalledTimes(2));
      expect(root.textContent, "a hidden task must not return from cache while its new read is pending").not.toContain(previous);
      expect(openCurrent()).toBeFalsy();
      if (view === "Week") expect(root.textContent).toContain("Unrelated Focus notes");
      else expect(root.textContent).toContain("Looking for Board tasks");

      await act(async () => { held.resolve(dueTask("new", current)); });
      await vi.waitFor(() => expect(openCurrent()).toBeTruthy());
      await act(() => need(openCurrent(), "current task").click());
      expect(mock.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", params: { task: "new" } });
      expect(root.textContent).not.toContain(previous);
      for (const write of [sharedUpdate, sharedRemove, mineUpdate, mineRemove]) expect(write).not.toHaveBeenCalled();
    } finally { held.resolve(dueTask("new", current)); }
  });

  it.each([
    { lane: "poll", workspace: "team:second", view: "Week" },
    { lane: "chip", workspace: "team:first", view: "River" },
  ])("keeps old Tasks due results out of a new scope after a pending $lane read in $view", async ({ lane, workspace, view }) => {
    mock.room.mockImplementation(async (name: string) => scopedRoom(name));
    const held = holdTaskRead();
    const fresh = holdTaskRead();
    const oldRead = vi.fn().mockResolvedValueOnce(dueTask("old", "First project's task")).mockReturnValueOnce(held.promise);
    const newRead = vi.fn(() => fresh.promise);
    mock.call.mockImplementation((name: string) => {
      expect(name).toBe("teamboard.tasks.list.v1");
      return mock.scopeKey === "first" ? oldRead() : newRead();
    });
    try {
      await act(async () => render(<App />, root));
      await vi.waitFor(() => expect(moreButton()).toBeTruthy());
      await act(() => need(button(view), view).click());
      await vi.waitFor(() => expect(root.textContent).toContain("First project's task"));
      if (lane === "poll") await act(async () => need(mock.refreshOverlays, "overlay interval")());
      else {
        await pressRow("Tasks due");
        await pressRow("Tasks due");
      }
      await vi.waitFor(() => expect(oldRead).toHaveBeenCalledTimes(2));
      await act(() => {
        mock.workspace = workspace;
        mock.scopeKey = "second";
        mock.onScope?.({ key: "second", kind: "project" });
      });
      await vi.waitFor(() => expect(mock.setTitle).toHaveBeenLastCalledWith("Schedule", "second"));
      await vi.waitFor(() => expect(button(view)).toBeTruthy());
      expect(root.textContent, "the replacement schedule must not render the prior scope's cached overlay").not.toContain("First project's task");
      await vi.waitFor(() => expect(newRead).toHaveBeenCalledTimes(1));
      await act(async () => {
        held.resolve(dueTask("old", "Late task from first project"));
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      });
      expect(root.textContent).not.toContain("Late task from first project");
      await act(async () => fresh.resolve(dueTask("new", "Second project's task")));
      await vi.waitFor(() => expect(root.textContent).toContain("Second project's task"));
      expect(root.textContent).not.toContain("First project's task");
      expect(mock.openView).not.toHaveBeenCalled();
      for (const write of [sharedUpdate, sharedRemove, mineUpdate, mineRemove]) expect(write).not.toHaveBeenCalled();
    } finally {
      held.resolve(dueTask("old", "Late task from first project"));
      fresh.resolve(dueTask("new", "Second project's task"));
    }
  });

  it.each(["team:second", "team:first"])("does not open an old Tasks due link after the shell changes context to %s before the scope event", async workspace => {
    mock.room.mockImplementation(async (name: string) => scopedRoom(name));
    mock.call.mockImplementation(async () => mock.scopeKey === "first" ? dueTask("old", "First project's link") : dueTask("new", "Second project's link"));
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("Week")).toBeTruthy());
    await act(() => need(button("Week"), "Week").click());
    await vi.waitFor(() => expect(button("First project's link")).toBeTruthy());
    const old = need(button("First project's link"), "previous project task link");
    await act(() => {
      mock.workspace = workspace;
      mock.scopeKey = "second";
      old.click();
    });
    expect(mock.openView, "an old task link must not navigate under the replacement workspace").not.toHaveBeenCalled();

    await act(() => mock.onScope?.({ key: "second", kind: "project" }));
    await vi.waitFor(() => expect(button("Second project's link")).toBeTruthy());
    await act(() => need(button("Second project's link"), "current project task link").click());
    expect(mock.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", params: { task: "new" } });
    for (const write of [sharedUpdate, sharedRemove, mineUpdate, mineRemove]) expect(write).not.toHaveBeenCalled();
  });


  const sharedPortfolioAction = "teamboard.portfolio.schedule.v1";
  const sharedReads = () => mock.call.mock.calls.filter(([action]) => action === sharedPortfolioAction).map(([, input]) => input);
  const sharedChips = () => [...root.querySelectorAll(".portfolio-milestone")].map(chip => ({
    text: chip.textContent, day: chip.getAttribute("data-shared-day"),
  }));
  const choosePortfolio = async (id: string) => {
    const picker = need(root.querySelector<HTMLSelectElement>('select[aria-label="Shared milestones portfolio"]'), "Portfolio chooser");
    await act(() => {
      picker.value = id;
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  const press = (label: string) => act(async () => need(button(label), label).click());
  /** The panel is offered from the header's More menu and closed with its own ✕. */
  const showPortfolio = () => pressRow("Shared portfolio milestones");
  const hidePortfolio = () => act(async () => need(root.querySelector<HTMLButtonElement>('button[aria-label="Hide shared portfolio milestones"]'), "Hide shared portfolio milestones").click());
  const portfolioOfferedClosed = async () => {
    expect(root.querySelector(".portfolio-schedule")).toBeNull();
    await openMore();
    expect(menuRow("Shared portfolio milestones")?.getAttribute("aria-current")).toBeNull();
    await closeMore();
  };

  it("puts only the chosen Portfolio's live milestones on the user's week, and forgets a late read from the previous workspace", async () => {
    const { default: board } = await import("../../teamboard/src/worker");
    const run = board[sharedPortfolioAction];
    const calls: { account: string; method: string; path: string; body?: unknown }[] = [];
    const portfolioA = { id: "pf_desktop", name: "Release", role: "viewer" };
    const portfolioB = { id: "pf_portal", name: "Release", role: "viewer" };
    const projects = [{ id: "prj_desktop", name: "Desktop" }, { id: "prj_portal", name: "Portal" }];
    const a = { shareId: "pfs_desktop", projectId: "prj_desktop", kind: "milestone", title: "Release check", due: "2024-02-05", done: false, notes: "Private board notes" };
    const b = { shareId: "pfs_portal", projectId: "prj_portal", kind: "milestone", title: "Release check", due: "2024-02-07", done: false };
    let milestones = [a, b];
    let release = () => {};
    let holdNext: Promise<void> | undefined;
    const holdOneRead = () => (holdNext = new Promise<void>(settle => { release = settle; }));
    mock.org = "org_fixture";
    mock.room.mockImplementation(async (name: string) => scopedRoom(name));
    const reads = () => calls.map(c => [c.account, c.method, c.path]);
    mock.call.mockImplementation(async (action: string, input) => {
      if (action !== sharedPortfolioAction) return { board: { columns: [] }, tasks: [] };
      const context = { account: mock.account, org: mock.org, workspace: mock.workspace, project: mock.scopeKey };
      const first = context.account === "fixture";
      const portfolio = first ? portfolioA : portfolioB;
      const wait = holdNext;
      holdNext = undefined;
      const data = await run(input, {
        context, actor: { kind: "app", appId: "dev.mini.schedule" }, settings: {}, log: () => {},
        invoke: async () => { throw new Error("No other actions allowed"); },
        cap: async <T,>(capability: string, operation: string, args?: unknown): Promise<T> => {
          const req = args as typeof calls[number];
          expect([capability, operation, req.account, req.method, req.body]).toEqual(["portal.api", "request", context.account, "GET", undefined]);
          calls.push(req);
          if (req.path === "orgs/org_fixture/portfolios") return { status: 200, body: { portfolios: [portfolio] } } as T;
          expect(req.path).toBe(`portfolios/${portfolio.id}`);
          return { status: 200, body: {
            portfolio, projects, items: first ? milestones : [{ ...b, shareId: "pfs_second", title: "Second team's handoff" }],
            withdrawn: [{ ...b, title: "Withdrawn old milestone" }], notes: "Neither calendar's private appointment",
          } } as T;
        },
      });
      if (wait) await wait;
      return data;
    });

    try {
      await act(async () => render(<App />, root));
      await vi.waitFor(() => expect(button("Week")).toBeTruthy());
      await press("Week");
      expect(sharedReads()).toEqual([]);
      await showPortfolio();
      await vi.waitFor(() => expect(root.querySelector('select[aria-label="Shared milestones portfolio"]')).toBeTruthy());
      expect(sharedReads()).toEqual([{}]);
      await choosePortfolio(portfolioA.id);
      expect(sharedReads()).toEqual([{}]);
      await press("Show milestones for this week");
      await vi.waitFor(() => expect(sharedChips()).toEqual([
        { day: "2024-02-05", text: "Shared milestone · Desktop: Release check" },
        { day: "2024-02-07", text: "Shared milestone · Portal: Release check" },
      ]));
      const viewedWeek = sharedReads()[1].weekStart;
      expect(["2024-02-04", "2024-02-05"]).toContain(viewedWeek);
      await act(async () => need(mock.refreshOverlays, "normal overlay interval")());
      expect(sharedReads()).toEqual([{}, { portfolioId: portfolioA.id, weekStart: viewedWeek }]);
      for (const hidden of ["Private board notes", "Withdrawn old milestone", "Neither calendar's private appointment"]) {
        expect(root.textContent).not.toContain(hidden);
      }

      milestones = [{ ...a, due: "2024-02-06" }];
      const updating = holdOneRead();
      const refresh = need(button("Refresh shared milestones"), "refresh for the focused week");
      await act(() => { refresh.focus(); refresh.click(); refresh.click(); });
      expect(sharedReads()).toHaveLength(3);
      expect(sharedChips()).toEqual([]);
      expect.soft(document.activeElement).toBe(refresh);
      expect.soft(root.contains(refresh)).toBe(true);
      expect.soft(refresh.getAttribute("aria-disabled")).toBe("true");
      expect.soft(refresh.getAttribute("aria-busy")).toBe("true");
      expect(root.textContent).toContain("Checking this week's shared milestones…");
      expect(refresh.textContent, "the button keeps its words while the one status line says it is checking").toBe("Refresh shared milestones");
      await act(() => refresh.click());
      expect(sharedReads()).toHaveLength(3);
      await act(async () => { release(); await updating; });
      await vi.waitFor(() => expect(sharedChips()).toEqual([
        { day: "2024-02-06", text: "Shared milestone · Desktop: Release check" },
      ]));
      expect.soft(button("Refresh shared milestones")).toBe(refresh);
      expect.soft(document.activeElement).toBe(refresh);
      expect(refresh.hasAttribute("aria-disabled")).toBe(false);
      expect(refresh.hasAttribute("aria-busy")).toBe(false);

      milestones = [{ ...a, title: "Late first workspace reply" }];
      const held = holdOneRead();
      await press("Refresh shared milestones");
      expect(sharedChips()).toEqual([]);
      expect(sharedReads()).toHaveLength(4);

      await act(() => {
        mock.account = "fixture-b";
        mock.workspace = "team:second";
        mock.scopeKey = "second";
        mock.onScope?.({ key: "second", kind: "project" });
      });
      await vi.waitFor(() => expect(mock.setTitle).toHaveBeenLastCalledWith("Schedule", "second"));
      await vi.waitFor(() => expect(root.querySelector(".portfolio-schedule")).toBeNull());
      await portfolioOfferedClosed();
      expect(sharedReads()).toHaveLength(4);
      await act(async () => { release(); await held; });
      expect(root.textContent).not.toContain("Late first workspace reply");

      await showPortfolio();
      await vi.waitFor(() => expect(root.querySelector('select[aria-label="Shared milestones portfolio"]')).toBeTruthy());
      expect([...need(root.querySelector('select[aria-label="Shared milestones portfolio"]'), "chooser").querySelectorAll("option")].map(o => o.value)).toEqual(["", portfolioB.id]);
      await choosePortfolio(portfolioB.id);
      await press("Show milestones for this week");
      await vi.waitFor(() => expect(sharedChips()).toEqual([
        { day: "2024-02-07", text: "Shared milestone · Portal: Second team's handoff" },
      ]));
      expect(reads().filter(([account]) => account === "fixture-b").map(([, method, path]) => [method, path])).toEqual([
        ["GET", "orgs/org_fixture/portfolios"], ["GET", "orgs/org_fixture/portfolios"], ["GET", "portfolios/pf_portal"],
      ]);
      const beforeWeekChange = sharedReads().length;
      const oldRefresh = need(button("Refresh shared milestones"), "old week refresh");
      await act(() => {
        need(root.querySelector<HTMLButtonElement>('button[aria-label="Next week"]'), "Next week").click();
        oldRefresh.click();
      });
      expect(sharedReads()).toHaveLength(beforeWeekChange);
      expect(sharedChips()).toEqual([]);
      await portfolioOfferedClosed();
      expect(mock.cap.mock.calls.filter(([, op]) => op === "set")).toEqual([]);
      for (const write of [sharedUpdate, sharedRemove, mineUpdate, mineRemove]) expect(write).not.toHaveBeenCalled();
      expect(mock.openView).not.toHaveBeenCalled();
    } finally { release(); }
  });

  it("keeps an unverifiable Portfolio response distinct from a confirmed empty week", async () => {
    mock.org = "org_fixture";
    mock.room.mockImplementation(async (name: string) => scopedRoom(name));
    let wrong = true;
    mock.call.mockImplementation(async (action: string, input) => {
      if (action !== sharedPortfolioAction) return { board: { columns: [] }, tasks: [] };
      if (!input.portfolioId) return { kind: "choices", portfolios: [{ id: "pf_release", name: "Release" }] };
      return { kind: "week", portfolioId: wrong ? "pf_different" : input.portfolioId, weekStart: input.weekStart,
        milestones: wrong ? [{ shareId: "pfs_other", title: "Wrong exact Portfolio", projectLabel: "Other", day: "2024-02-05" }] : [] };
    });
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("Week")).toBeTruthy());
    await press("Week");
    await showPortfolio();
    await vi.waitFor(() => expect(root.querySelector('select[aria-label="Shared milestones portfolio"]')).toBeTruthy());
    await choosePortfolio("pf_release");
    await press("Show milestones for this week");
    await vi.waitFor(() => expect(root.textContent).toContain("Shared portfolio milestones are unavailable."));
    expect(root.textContent).not.toContain("No shared milestones in this week.");
    expect(root.textContent).not.toContain("Wrong exact Portfolio");
    expect(sharedChips()).toEqual([]);

    wrong = false;
    await press("Check portfolios again");
    await vi.waitFor(() => expect(root.querySelector('select[aria-label="Shared milestones portfolio"]')).toBeTruthy());
    await choosePortfolio("pf_release");
    await press("Show milestones for this week");
    await vi.waitFor(() => expect(root.textContent).toContain("No shared milestones in this week."));
    expect(root.textContent).not.toContain("unavailable.");
    await hidePortfolio();
    expect(root.textContent).not.toContain("No shared milestones in this week.");
    expect(mock.cap.mock.calls.filter(([, op]) => op === "set")).toEqual([]);
    for (const write of [sharedUpdate, sharedRemove, mineUpdate, mineRemove]) expect(write).not.toHaveBeenCalled();
  });

  it("offers the River only while the lab is on", async () => {
    mock.settings = {};
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("Week")).toBeTruthy());
    expect(button("River")).toBeUndefined();
    await act(() => mock.onSettings?.({ labsRiver: true }));
    expect(button("River")).toBeTruthy();
    await act(() => need(button("River"), "River").click());
    expect(root.querySelector(".river-view")).toBeTruthy();
    await act(() => mock.onSettings?.({ labsRiver: false }));
    expect(root.querySelector(".river-view")).toBeNull();
    expect(button("River")).toBeUndefined();
  });

  it.each(["River", "Day fallback", "Month"] as const)(
    "Today uses the current local date before the clock refreshes (%s)",
    async target => {
      // New month and day, one second after local midnight, before the 30-second clock refresh.
      const before = new Date(2024, 1, 29, 23, 59, 59);
      const today = new Date(2024, 2, 1, 0, 0, 0);
      vi.setSystemTime(before);
      await act(async () => render(<App />, root));
      await vi.waitFor(() => expect(button("River")).toBeTruthy());
      const view = target === "Month" ? "Month" : "River";
      await act(() => need(button(view), view).click());
      const period = view === "Month" ? "month" : "day";
      const back = need(root.querySelector<HTMLButtonElement>(`button[aria-label="Previous ${period}"]`), "previous period");
      await act(() => back.click());
      if (target === "Day fallback") {
        await act(() => need(mock.onSettings, "live settings listener")({ labsRiver: false }));
        expect(button("Day")?.getAttribute("aria-selected")).toBe("true");
      }
      const jump = need(button("Today"), "Today from previous period");
      expect(root.querySelector(".range")?.textContent).not.toContain("March");
      vi.setSystemTime(today);
      await act(() => jump.click());
      const picked = target === "Day fallback" ? "Day" : view;
      expect(button(picked)?.getAttribute("aria-selected")).toBe("true");
      const heading = view === "Month"
        ? today.toLocaleDateString(undefined, { month: "long", year: "numeric" })
        : today.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
      expect(root.querySelector(".range")?.textContent).toBe(heading);
      expect(button("Today")).toBeUndefined();
    },
  );

  it("keeps a far date when changing River direction and steps across the month boundary from that date", async () => {
    mock.shared = [
      { id: "last-april", seq: 1, value: ev({ title: "April's last event", start: new Date(2024, 3, 30, 23, 15).getTime(), end: new Date(2024, 3, 30, 23, 45).getTime() }) },
      { id: "first-may", seq: 1, value: ev({ title: "May's first event", start: new Date(2024, 4, 1, 8).getTime(), end: new Date(2024, 4, 1, 8, 30).getTime() }) },
    ];
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("Month")).toBeTruthy());
    await act(() => need(button("Month"), "Month tab").click());
    const press = async (label: string) => {
      const control = need(root.querySelector<HTMLButtonElement>(`header button[aria-label="${label}"]`), label);
      await act(() => control.click());
    };
    await press("Next month");
    await press("Next month");
    await act(() => need(root.querySelector<HTMLButtonElement>('.month-day[data-day="2024-04-30"] .month-open'), "April 30").click());
    await act(() => need(button("River"), "River tab").click());
    const river = () => need(root.querySelector(".river-view"), "River");
    const range = (d: Date) => d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
    const heading = () => root.querySelector(".range")?.textContent;
    const april = new Date(2024, 3, 30);
    const may = new Date(2024, 4, 1);
    expect(heading()).toBe(range(april));
    expect(river().textContent).toContain("April's last event");
    const changeDirection = async (from: string, to: string, arrow: string) => {
      const control = need(button(from), from);
      control.focus();
      await act(() => { control.dispatchEvent(new KeyboardEvent("keydown", { key: arrow, bubbles: true, cancelable: true })); });
      await vi.waitFor(() => expect(document.activeElement).toBe(button(to)));
      expect(button(to)?.getAttribute("aria-selected")).toBe("true");
    };
    await changeDirection("Down", "Across", "ArrowRight");
    expect(river().classList.contains("across")).toBe(true);
    expect(heading()).toBe(range(april));
    await press("Next day");
    expect(heading()).toBe(range(may));
    expect(river().textContent).toContain("May's first event");
    expect(river().textContent).not.toContain("April's last event");
    expect(river().querySelector(".river-now")).toBeNull();
    await changeDirection("Across", "Down", "ArrowLeft");
    expect(heading()).toBe(range(may));
    await press("Previous day");
    expect(heading()).toBe(range(april));
    expect(river().textContent).toContain("April's last event");
    expect(river().textContent).not.toContain("May's first event");
  });

  it("shows each real hour once on a spring-forward day and keeps normal-day hour markers", async () => {
    const prior = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      vi.setSystemTime(new Date(2024, 2, 9, 9, 30));
      expect(new Date(2024, 2, 10, 2).getHours()).toBe(3);
      mock.shared = [9, 10, 11].map(d => ({
        id: `early-${d}`,
        seq: 1,
        value: ev({ title: "Early slot", start: new Date(2024, 2, d, 1).getTime(), end: new Date(2024, 2, d, 1, 30).getTime() }),
      }));
      await act(async () => render(<App />, root));
      await vi.waitFor(() => expect(button("River")).toBeTruthy());
      await act(() => need(button("River"), "River tab").click());
      const hours = () => [...root.querySelectorAll(".river-gutter .hour")].slice(0, 3).map(el => el.textContent);
      const one = need(hours()[0], "1 a.m. tick");
      const two = need(hours()[1], "2 a.m. tick");
      const three = need(hours()[2], "3 a.m. tick");
      expect(new Set([one, two, three]).size).toBe(3);
      const next = need(root.querySelector<HTMLButtonElement>('header button[aria-label="Next day"]'), "Next day");
      await act(() => next.click());
      expect(hours().slice(0, 2)).toEqual([one, three]);
      expect(hours()).not.toContain(two);
      expect(hours().filter(label => label === three)).toHaveLength(1);
      await act(() => next.click());
      expect(hours()).toEqual([one, two, three]);
    } finally {
      if (prior === undefined) delete process.env.TZ;
      else process.env.TZ = prior;
    }
  });

  it("takes River event search to Agenda without hiding busy time", async () => {
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    const input = () => root.querySelector<HTMLInputElement>('input[aria-label="Search events"]');
    const search = (value: string) => act(() => {
      const field = need(input(), "Search events field");
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await search("Design review");
    await act(() => need(button("River"), "River").click());
    expect(root.querySelector(".river-view")?.textContent).toContain("1:1 with Ama and Design review overlap for 30 minutes");
    // The same field is in River: typing there shows the results in Agenda, and focus stays in the field.
    expect(input()?.value).toBe("Design review");
    need(input(), "Search events field in River").focus();
    await search("Design review");

    const agenda = need(root.querySelector('[aria-label="Agenda"]'), "Agenda");
    expect(document.activeElement).toBe(input());
    expect(input()?.value).toBe("Design review");
    expect(agenda.textContent).toContain("Design review");
    expect(agenda.textContent).not.toContain("1:1 with Ama");
    await search("1:1 with Ama");
    expect(agenda.textContent).toContain("1:1 with Ama");
    expect(agenda.textContent).not.toContain("Design review");
    expect(sharedUpdate).not.toHaveBeenCalled();
    expect(mineUpdate).not.toHaveBeenCalled();
  });

  const sameTitleTasks = [
    { id: "t1", title: "Write the release notes", due: "2024-02-05", columnId: "todo" },
    { id: "t2", title: "Write the release notes", due: "2024-02-07", columnId: "todo" },
  ];
  const showSameTitleTasks = async () => {
    mock.call.mockResolvedValue({ tasks: sameTitleTasks });
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River").click());
    await vi.waitFor(() => expect(root.querySelectorAll(".river-task")).toHaveLength(2));
  };
  const sameTitleRow = (when: "due" | "soon") =>
    need(root.querySelector<HTMLElement>(`.river-task.${when}`), `${when} task row`);

  it.each(["mine", "shared"] as const)("does not attach an older %s event to same-title tasks", async (room) => {
    mock[room].push({ id: "unlinked", seq: 4, value: ev({ title: sameTitleTasks[0].title, kind: "build", notes: PLANNED_NOTE }) });
    await showSameTitleTasks();

    // Calendar blocks still appear; neither task should lose its own due date or claim this block.
    expect([...root.querySelectorAll(".river-stone")].some(el => el.textContent?.includes(sameTitleTasks[0].title))).toBe(true);
    expect(sameTitleRow("due").textContent).toContain("Due this day");
    expect(sameTitleRow("soon").textContent).toContain("Due");
    expect(root.querySelector(".river-tasks")?.textContent).not.toContain("Planned");
    await act(() => need(sameTitleRow("soon").querySelector<HTMLButtonElement>(".river-task-open"), "second task opener").click());
    expect(mock.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t2" } });
    expect(mineUpdate).not.toHaveBeenCalled();
    expect(sharedUpdate).not.toHaveBeenCalled();
  });

  it("labels only the exact task with a current confirmed Plan here receipt", async () => {
    await showSameTitleTasks();
    const readsBefore = mock.call.mock.calls.length;
    await act(() => need(sameTitleRow("due").querySelector<HTMLButtonElement>(".river-task-pick"), "due task picker").click());
    await act(async () => need(buttonStarting("Plan here"), "plan here").click());

    expect(sameTitleRow("due").textContent).toContain("Planned");
    expect(sameTitleRow("due").textContent).toContain("Due this day");
    expect(sameTitleRow("soon").textContent).not.toContain("Planned");
    expect(sameTitleRow("soon").textContent).toContain("Due");
    expect(mineUpdate).toHaveBeenCalledTimes(1);
    const [, value] = need(mineUpdate.mock.calls[0], "confirmed update");
    expect(value).toEqual({ title: sameTitleTasks[0].title, kind: "build", host, attendees: [], notes: PLANNED_NOTE,
      start: expect.any(Number), end: expect.any(Number) });
    expect(sharedUpdate).not.toHaveBeenCalled();
    expect(mock.call).toHaveBeenCalledTimes(readsBefore);

    // A newer event revision must not leave its old time on the task row.
    const entry = need(mock.mine[0], "saved block");
    mock.mine = [{ ...entry, seq: 8, value: { ...(entry.value as ScheduleEvent), end: at(11) } }];
    await act(() => need(button("Week"), "Week").click());
    await act(() => need(button("River"), "River").click());
    expect(sameTitleRow("due").textContent).not.toContain("Planned");
    expect(sameTitleRow("due").textContent).toContain("Due this day");
  });

  it("keeps the due labels while a Plan here write is only pending", async () => {
    mineUpdate.mockImplementationOnce(async (id, value) => {
      const queued = { id, value, seq: 0.5, pending: true as const };
      mock.mine = [...mock.mine, queued];
      return queued;
    });
    await showSameTitleTasks();
    await act(() => need(sameTitleRow("due").querySelector<HTMLButtonElement>(".river-task-pick"), "due task picker").click());
    await act(async () => need(buttonStarting("Plan here"), "plan here").click());

    expect(mineUpdate).toHaveBeenCalledTimes(1);
    expect(sameTitleRow("due").textContent).toContain("Due this day");
    expect(sameTitleRow("soon").textContent).toContain("Due");
    expect(root.querySelector(".river-tasks")?.textContent).not.toContain("Planned");
  });

  it("labels free time, shows the overlap, and plans a task as an Only me block that can be undone", async () => {
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Write the release notes"));

    const text = root.textContent!;
    expect(text).toContain("45 minutes free before Design review");
    expect(text).toContain("1:1 with Ama and Design review overlap for 30 minutes");
    expect(text).toContain("6 hours 45 minutes free after 1:1 with Ama");
    expect(root.querySelector(".river-now")?.getAttribute("aria-label")).toContain("Now");

    // Pick the task, then place it in the open water before Design review.
    await act(() => need(buttonStarting("Write the release notes"), "release notes block").click());
    const pool = [...root.querySelectorAll(".river-pool")].find((p) => p.getAttribute("aria-label")?.startsWith("45 minutes free before Design review"))!;
    const here = [...pool.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Plan here"))!;
    await act(async () => { here.click(); });

    expect(mineUpdate).toHaveBeenCalledTimes(1);
    const [, value] = mineUpdate.mock.calls[0]!;
    expect(value).toEqual({ title: "Write the release notes", kind: "build", start: at(9, 30), end: at(10, 15), host, attendees: [], notes: PLANNED_NOTE });
    // Nothing that is shared, and no event with guests, was touched.
    expect(sharedUpdate).not.toHaveBeenCalled();
    expect(sharedRemove).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(root.querySelector(".river-planned")?.textContent).toContain("only on this device"));

    await act(async () => { need(button("Undo"), "Undo").click(); });
    const id = need(mineUpdate.mock.calls[0], "first update")[0];
    expect(mineRemove).toHaveBeenCalledExactlyOnceWith(id, { ifSeq: 7 });
    expect(root.querySelector(".river-planned")).toBeNull();
    expect(root.textContent).toContain("back off the river");
  });

  it("does not plan a task from the River control after the lab is turned off", async () => {
    await act(async () => render(<App />, root));
    const openRiver = async () => {
      await vi.waitFor(() => expect(button("River")).toBeTruthy());
      await act(() => need(button("River"), "River").click());
      await vi.waitFor(() => expect(root.textContent).toContain("Write the release notes"));
      await act(() => need(buttonStarting("Write the release notes"), "task").click());
      return need(buttonStarting("Plan here"), "Plan here");
    };
    const oldPlan = await openRiver();
    await act(async () => { mock.onSettings?.({ labsRiver: false }); oldPlan.click(); });
    expect(mineUpdate).not.toHaveBeenCalled();
    expect(sharedUpdate).not.toHaveBeenCalled();

    await act(() => mock.onSettings?.({ labsRiver: true }));
    const plan = await openRiver();
    await act(async () => { plan.click(); });
    expect(mineUpdate).toHaveBeenCalledTimes(1);
    expect(sharedUpdate).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(button("Undo")).toBeTruthy());
  });

  it.each(["while off", "after re-enabling"])("shows no undo from a plan that finished after the lab was turned off (%s)", async timing => {
    let finish: () => void = () => {};
    mineUpdate.mockImplementationOnce((id: string, value: unknown) => new Promise((resolve) => {
      finish = () => { mock.mine.push({ id, value, seq: 7 }); resolve({ id, value, seq: 7 }); };
    }));
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Write the release notes"));
    await act(() => need(buttonStarting("Write the release notes"), "release notes block").click());
    await act(async () => { need(buttonStarting("Plan here"), "Plan here").click(); });
    await act(() => mock.onSettings?.({ labsRiver: false }));
    if (timing === "while off") await act(async () => { finish(); });
    await act(() => mock.onSettings?.({ labsRiver: true }));
    await act(() => need(button("River"), "River").click());
    if (timing === "after re-enabling") await act(async () => { finish(); });
    expect(root.querySelector(".river-planned")).toBeNull();
    expect(root.querySelector(".river-tasks")?.textContent).not.toContain("Planned");
    expect(mineUpdate).toHaveBeenCalledTimes(1);
    expect(mock.mine).toHaveLength(1);
    expect(mineRemove).not.toHaveBeenCalled();
    expect(sharedUpdate).not.toHaveBeenCalled();
  });

  it("undoes one private block once without removing the newer undo offer", async () => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    mineRemove.mockReturnValueOnce(held);
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Write the release notes"));
    const plan = async () => {
      await act(() => need(buttonStarting("Write the release notes"), "release notes block").click());
      await act(() => need(buttonStarting("Plan here"), "Plan here").click());
      await vi.waitFor(() => expect(button("Undo")).toBeTruthy());
    };
    await plan();
    const first = need(mineUpdate.mock.calls[0], "first update")[0];
    const undo = need(button("Undo"), "Undo");
    try {
      await act(() => { undo.click(); undo.click(); });
      expect(mineRemove).toHaveBeenCalledExactlyOnceWith(first, { ifSeq: 7 });
      await plan();
      expect(mineUpdate).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => { release(); await held; });
    }
    const second = need(mineUpdate.mock.calls[1], "second update")[0];
    expect(second).not.toBe(first);
    expect(button("Undo")).toBeTruthy();
    expect(root.textContent).not.toContain("back off the river");
    await act(() => need(button("Undo"), "Undo").click());
    expect(mineRemove).toHaveBeenLastCalledWith(second, { ifSeq: 7 });
    expect(sharedRemove).not.toHaveBeenCalled();
  });

  it.each([true, false])("reports a missing River block only in the current workspace (changed: %s)", async changed => {
    mock.room.mockImplementation(async (name: string) => name === PRIVATE_ROOM
      ? { ...scopedRoom(name), get: mineGet, remove: mineRemove }
      : scopedRoom(name));
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River").click());
    await vi.waitFor(() => expect(buttonStarting("Write the release notes")).toBeTruthy());
    await act(() => need(buttonStarting("Write the release notes"), "task").click());
    await act(() => need(buttonStarting("Plan here"), "Plan here").click());
    await vi.waitFor(() => expect(button("Undo")).toBeTruthy());
    const id = need(mineUpdate.mock.calls[0], "old write")[0];
    const undo = need(button("Undo"), "old Undo");
    mineGet.mockClear();
    await act(() => {
      if (changed) {
        mock.workspace = "team:second";
        mock.scopeKey = "second";
      } else {
        // Simulate an actual missing block in the still-current room.
        mock.mine = [];
      }
      undo.click();
    });
    expect(mineRemove).not.toHaveBeenCalled();
    expect(sharedRemove).not.toHaveBeenCalled();
    expect(mock.mine.map(x => x.id)).toEqual(changed ? [id] : []);
    if (!changed) {
      expect(mineGet).toHaveBeenCalledExactlyOnceWith(id);
      expect(root.textContent).toContain("That block is already gone.");
      return;
    }
    expect(mineGet).not.toHaveBeenCalled();
    expect(root.textContent).not.toContain("That block is already gone.");
    expect(button("Undo")).toBeUndefined();
    await act(() => need(mock.onScope, "scope event")({ key: "second", kind: "project" }));
    await vi.waitFor(() => expect(mock.setTitle).toHaveBeenLastCalledWith("Schedule", "second"));
    expect(button("Undo")).toBeUndefined();
    expect(root.textContent).not.toContain("That block is already gone.");
  });

  it.each(["confirmed", "removal refused", "copy unconfirmed", "unrelated plan"] as const)("retires a River plan receipt only when its Shared copy is confirmed (%s)", async outcome => {
    let confirmCopy!: () => void;
    let finishRemoval!: () => void;
    const copied = new Promise<void>(resolve => { confirmCopy = resolve; });
    const removed = new Promise<void>(resolve => { finishRemoval = resolve; });
    mineUpdate.mockImplementationOnce(async (id, value) => {
      const entry = { id, value, seq: 7 };
      mock.mine = [...mock.mine, entry];
      return entry;
    });
    const toShared = vi.fn(async (id: string, value: unknown, _guard: { ifSeq: number }) => {
      await copied;
      const entry = { id, value, seq: 12, ...(outcome === "copy unconfirmed" ? { pending: true } : {}) };
      mock.shared = [...mock.shared, entry];
      return entry;
    });
    const fromPrivate = vi.fn(async (ops: { id: string; ifSeq: number }[], options: { onApplied: () => void }) => {
      await removed;
      if (outcome === "removal refused") throw new Error("Fixture source removal refused");
      mock.mine = mock.mine.filter(entry => entry.id !== ops[0]?.id);
      options.onApplied();
    });
    mock.room.mockImplementation(async (name: string) => name === PRIVATE_ROOM
      ? { ...scopedRoom(name), get: mineGet, remove: mineRemove, batch: fromPrivate }
      : { ...scopedRoom(name), get: (id: string) => mock.shared.find(entry => entry.id === id), update: toShared, remove: sharedRemove });
    const editor = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Edit event"]') ?? document.querySelector<HTMLElement>('[role="dialog"]');
    const title = "Write the release notes";
    const newer = "Newer synthetic task";
    if (outcome === "unrelated plan") {
      mock.call.mockImplementation(async () => ({ tasks: [
        { id: "t1", title, due: "2024-02-05" }, { id: "t2", title: newer, due: "2024-02-05" },
      ] }));
    }
    try {
      await act(async () => render(<App />, root));
      await vi.waitFor(() => expect(button("River")).toBeTruthy());
      await act(() => need(button("River"), "River").click());
      await vi.waitFor(() => expect(buttonStarting(title)).toBeTruthy());
      await act(() => need(buttonStarting(title), "task").click());
      await act(() => need(buttonStarting("Plan here"), "Plan here").click());
      await vi.waitFor(() => expect(button("Undo")).toBeTruthy());
      const id = need(mineUpdate.mock.calls[0], "original plan")[0];
      let newerId: string | undefined;
      if (outcome === "unrelated plan") {
        await act(() => need(buttonStarting(newer), "second task").click());
        await act(() => need(buttonStarting("Plan here"), "second Plan here").click());
        await vi.waitFor(() => expect(root.querySelector(".river-planned")?.textContent).toContain(newer));
        newerId = need(mineUpdate.mock.calls[1], "second plan")[0];
        expect(newerId).not.toBe(id);
      }
      const stone = () => [...root.querySelectorAll<HTMLButtonElement>(".river-stone")].find((x) => x.textContent?.includes(title));
      await vi.waitFor(() => expect(stone()?.textContent).toContain("Only me"));
      await act(() => need(stone(), "original private stone").click());
      const dialog = need(editor(), "event editor");
      const choice = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === "Everyone here");
      await act(() => need(choice, "Everyone here").click());
      const save = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === "Save");
      await act(() => need(save, "Save").click());
      await vi.waitFor(() => expect(toShared).toHaveBeenCalledExactlyOnceWith(id, expect.objectContaining({ title }), { ifSeq: 0 }));
      expect(root.querySelector(".river-planned")?.textContent).toContain("only on this device");
      const owned = need(dialog.querySelector<HTMLElement>("input"), "editable focus");
      owned.focus();
      expect(document.activeElement === owned).toBe(true);

      await act(async () => { confirmCopy(); await copied; });
      if (outcome === "copy unconfirmed") {
        expect(fromPrivate).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(editor()?.textContent).toContain("The destination copy could not be confirmed"));
        expect(button("Undo")).toBeTruthy();
        expect(mock.mine.map(x => x.id)).toEqual([id]);
        return;
      }
      expect(fromPrivate).toHaveBeenCalledExactlyOnceWith([{ op: "del", id, ifSeq: 7 }], expect.objectContaining({ onApplied: expect.any(Function) }));
      expect(mock.shared.filter(x => x.id === id)).toHaveLength(1);
      expect(mock.mine.some(entry => entry.id === id), "the original still exists while the source response is held").toBe(true);
      if (newerId) {
        expect(root.querySelector(".river-planned")?.textContent).toContain(newer);
        expect(button("Undo")).toBeTruthy();
      } else {
        expect(Boolean(root.querySelector(".river-planned")), "a confirmed Shared copy cannot still be advertised as Only me").toBe(false);
        expect(button("Undo")).toBeUndefined();
      }
      expect(document.activeElement === owned).toBe(true);
      await act(async () => { finishRemoval(); await removed; });
      if (outcome === "removal refused") {
        await vi.waitFor(() => expect(editor()?.textContent).toContain("The event was copied, but the old one could not be removed"));
        expect(mock.mine.map(x => x.id)).toEqual([id]);
      } else {
        await vi.waitFor(() => expect(editor()).toBeNull());
        expect(mock.mine.map(entry => entry.id)).toEqual(newerId ? [newerId] : []);
      }
      expect(Boolean(button("Undo"))).toBe(!!newerId);
      expect(sharedRemove).not.toHaveBeenCalled();
      expect(mineRemove).not.toHaveBeenCalled();
    } finally {
      confirmCopy();
      finishRemoval();
    }
  });


  it("leaves a block that changed after it was planned", async () => {
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Write the release notes"));
    await act(() => need(buttonStarting("Write the release notes"), "release notes block").click());
    await act(async () => { need(buttonStarting("Plan here"), "Plan here").click(); });
    await vi.waitFor(() => expect(button("Undo")).toBeTruthy());
    mock.mine[0]!.seq = 8;
    await act(async () => { need(button("Undo"), "Undo").click(); });
    expect(mineRemove).not.toHaveBeenCalled();
    expect(root.textContent).toContain("changed after you planned it");
  });
});

describe("buoys, the river across and the next two islands", () => {
  const sharedUpdate = vi.fn(async () => ({ seq: 1 }));
  const mineUpdate = vi.fn(async (id: string, value: unknown) => { mock.mine.push({ id, value, seq: 7 }); return { id, value, seq: 7 }; });
  const mineRemove = vi.fn(async () => {});
  const mineGet = vi.fn((id: string) => mock.mine.find((e) => e.id === id));
  let restoreWidth: (() => void) | null = null;

  beforeEach(() => {
    mock.shared = [
      { id: "standup", seq: 1, value: ev({ title: "Standup", start: at(9), end: at(9, 15) }) },
      { id: "review", seq: 1, value: ev({ title: "Design review", kind: "review", start: at(10, 15), end: at(11), attendees: [{ id: "u2", name: "Ama" }] }) },
      { id: "oneone", seq: 1, value: ev({ title: "1:1 with Ama", start: at(10, 30), end: at(11, 15), attendees: [{ id: "u2", name: "Ama" }] }) },
      { id: "ping", seq: 1, value: ev({ title: "Post check-in", start: at(12, 30), end: at(12, 40) }) },
    ];
    mock.mine = [];
    for (const f of [sharedUpdate, mineUpdate, mineRemove, mineGet]) f.mockClear();
    mock.room.mockImplementation(async (name: string) => name === PRIVATE_ROOM
      ? { scope: { key: "private", label: { workspace: "Me" }, kind: "personal" }, status: "connected", close: vi.fn(), update: mineUpdate, remove: mineRemove, get: mineGet }
      : { scope: { key: "team", label: { workspace: "Team" }, kind: "workspace", self: host }, status: "connected", close: vi.fn(), update: sharedUpdate, remove: vi.fn(), get: (id: string) => mock.shared.find((e) => e.id === id) });
    mock.call.mockImplementation(async (action: string) => action === "teamboard.tasks.list.v1"
      ? { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "t1", title: "Write the release notes", due: "2024-02-05", columnId: "todo" }] }
      : Promise.reject(new Error("not here")));
  });
  afterEach(() => { restoreWidth?.(); restoreWidth = null; });
  /** The title in the event dialog, when it is open. */
  const dialogTitle = () => document.querySelector<HTMLInputElement>('[placeholder="What is it?"]')?.value;
  const closeDialog = () => act(() => need([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Cancel"), "Cancel").click());

  const openRiver = async () => {
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Write the release notes"));
  };

  it("floats a check-in on the water as a buoy with its own name, without breaking the open water around it", async () => {
    await openRiver();
    const buoy = need(root.querySelector<HTMLButtonElement>(".river-buoy"), "buoy");
    expect(buoy.tagName).toBe("BUTTON");
    expect(buoy.getAttribute("aria-label")).toMatch(/^Check-in: Post check-in at 12:30\s?PM, 10 minutes$/);
    expect([...root.querySelectorAll(".river-stone")].map((x) => x.textContent)).not.toContainEqual(expect.stringContaining("Post check-in"));
    // The water after 1:1 with Ama still reads as one stretch, past the buoy.
    expect(root.textContent).toContain("6 hours 45 minutes free after 1:1 with Ama");
    expect(root.querySelector(".river-checkins")?.textContent).toContain("Post check-in");
    // Read-only on the river: pressing it opens the usual dialog and writes nothing.
    await act(() => buoy.click());
    await vi.waitFor(() => expect(dialogTitle()).toBe("Post check-in"));
    await closeDialog();
    expect(sharedUpdate).not.toHaveBeenCalled();
  });

  it("runs across when chosen, remembers that on this device, and still plans and undoes there", async () => {
    await openRiver();
    expect(root.querySelector(".river-view.across")).toBeNull();
    const across = need([...root.querySelectorAll<HTMLButtonElement>(".river-direction [role=tab]")].find((b) => b.textContent === "Across"), "Across");
    await act(() => across.click());
    expect(root.querySelector(".river-view.across")).toBeTruthy();
    expect(mock.cap).toHaveBeenCalledWith("storage.kv", "set", { key: LAYOUT_KEY, value: "horizontal" });

    // Pools are laid out left to right.
    const pool = need([...root.querySelectorAll<HTMLElement>(".river-pool")].find((p) => p.getAttribute("aria-label")?.startsWith("45 minutes free before Design review")), "pool");
    expect(pool.style.left).not.toBe("");
    expect(pool.style.top).toBe("");

    await act(() => need(buttonStarting("Write the release notes"), "task").click());
    await act(async () => { need([...pool.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Plan here")), "Plan here").click(); });
    expect(mineUpdate).toHaveBeenCalledTimes(1);
    expect(sharedUpdate).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(button("Undo")).toBeTruthy());
    await act(async () => { need(button("Undo"), "Undo").click(); });
    expect(mineRemove).toHaveBeenCalledExactlyOnceWith(need(mineUpdate.mock.calls[0], "update")[0], { ifSeq: 7 });
  });

  it.each([["Across", "horizontal", "vertical"], ["Down", "vertical", "horizontal"]])(
    "keeps the chosen direction when the initial layout read finishes late (%s) and remembers it after reopening",
    async (choice, layout, stale) => {
      restoreWidth = frameWidth(1000);
      mock.installed = [];
      mock.account = "";
      mock.workspace = "local:fixture";
      mock.room.mockResolvedValue({ scope: { key: "local:fixture", kind: "personal", label: { workspace: "Fixture" } }, status: "connected", close: vi.fn() });
      let saved = stale;
      let finishRead: ((result: { value: string }) => void) | undefined;
      const initialRead = new Promise<{ value: string }>((resolve) => { finishRead = resolve; });
      let reads = 0;
      mock.cap.mockImplementation(async (_cap, action, input) => {
        const slot = input as { key?: string; value?: string };
        if (slot.key !== LAYOUT_KEY) return {};
        if (action === "get") return ++reads === 1 ? initialRead : { value: saved };
        if (action === "set" && slot.value) saved = slot.value;
        return {};
      });
      const openLocalRiver = async () => {
        await act(async () => render(<App />, root));
        await vi.waitFor(() => expect(button("River")).toBeTruthy());
        await act(() => need(button("River"), "River").click());
      };
      const selected = () => root.querySelector('.river-direction [role="tab"][aria-selected="true"]')?.textContent;

      await openLocalRiver();
      expect(reads).toBe(1);
      expect(selected()).toBe("Down");
      await act(() => need(button(choice), choice).click());
      expect(selected()).toBe(choice);
      expect(saved).toBe(layout);

      await act(async () => { need(finishRead, "initial layout read")({ value: stale }); await initialRead; });
      expect(selected()).toBe(choice);
      expect(!!root.querySelector(".river-view.across")).toBe(layout === "horizontal");

      await act(() => render(null, root));
      await openLocalRiver();
      expect(reads).toBe(2);
      expect(selected()).toBe(choice);
      expect(mock.cap.mock.calls.filter(([, action]) => action === "set")).toEqual([
        ["storage.kv", "set", { key: LAYOUT_KEY, value: layout }],
      ]);
      expect(mock.call).not.toHaveBeenCalled();
    },
  );

  it.each(["saved", "rejected"])("remembers Down after Across finishes late (%s)", async (first) => {
    restoreWidth = frameWidth(1000);
    let release: (() => void) | undefined;
    const slow = new Promise<void>((resolve) => { release = resolve; });
    let saved = "vertical";
    const writes: string[] = [];
    mock.cap.mockImplementation(async (_cap, action, input) => {
      const slot = input as { key?: string; value?: string };
      if (slot.key !== LAYOUT_KEY) return {};
      if (action === "get") return { value: saved };
      if (action === "set" && slot.value) {
        writes.push(slot.value);
        if (writes.length === 1) {
          await slow;
          if (first === "rejected") throw new Error("Storage unavailable");
        }
        saved = slot.value;
      }
      return {};
    });
    await openRiver();
    await act(() => need(button("Across"), "Across").click());
    await act(() => need(button("Down"), "Down").click());
    expect(root.querySelector(".river-view.across")).toBeNull();
    await act(async () => { need(release, "layout write")(); await slow; });
    await vi.waitFor(() => expect(writes).toEqual(["horizontal", "vertical"]));
    expect(saved).toBe("vertical");
    await act(() => render(null, root));
    await openRiver();
    expect(root.querySelector('.river-direction [aria-selected="true"]')?.textContent).toBe("Down");
  });

  it("opens across when this device remembers it", async () => {
    mock.cap.mockImplementation(async (...args: unknown[]) => ((args[2] as { key?: string })?.key === LAYOUT_KEY ? { value: "horizontal" } : {}));
    await openRiver();
    await vi.waitFor(() => expect(root.querySelector(".river-view.across")).toBeTruthy());
    expect(mock.cap).toHaveBeenCalledWith("storage.kv", "get", { key: LAYOUT_KEY });
  });

  it("identifies the Only me island when it otherwise matches the shared one", async () => {
    restoreWidth = frameWidth(400);
    mock.installed = [];
    mock.shared = [{ id: "shared-review", seq: 1, value: ev({ title: "Review" }) }];
    mock.mine = [{ id: "personal-review", seq: 1, value: ev({ title: "Review" }) }];
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River").click());
    const cards = () => [...root.querySelectorAll<HTMLButtonElement>(".river-islands .river-isle")];
    await vi.waitFor(() => expect(cards()).toHaveLength(2));
    expect(cards().map((card) => card.querySelector(".t")?.textContent)).toEqual(["Review", "Review"]);
    const detail = (card: HTMLButtonElement) => card.querySelector(".river-stone-when")?.textContent ?? "";
    expect(cards().filter((card) => detail(card).startsWith("Only me · "))).toHaveLength(1);
    const mine = need(cards().find((card) => detail(card).startsWith("Only me · ")), "Only me review");
    const shared = need(cards().find((card) => card !== mine), "shared review");
    expect(detail(mine).slice("Only me · ".length)).toBe(detail(shared));

    const audience = () => root.querySelector("[role=dialog] .audience")?.textContent?.trim();
    await act(() => mine.click());
    await vi.waitFor(() => expect(audience()).toBe("Only you, on this device"));
    expect(mineGet).toHaveBeenCalledExactlyOnceWith("personal-review");
    await closeDialog();
    await act(() => shared.click());
    await vi.waitFor(() => expect(audience()).toBe("Everyone in Team"));
    expect(dialogTitle()).toBe("Review");
    await closeDialog();
    expect(sharedUpdate).not.toHaveBeenCalled();
    expect(mineUpdate).not.toHaveBeenCalled();
    expect(mineRemove).not.toHaveBeenCalled();
    expect(mock.call).not.toHaveBeenCalled();
    expect(mock.openView).not.toHaveBeenCalled();
  });

  it.each(["direction", "header", "unfocused pane", "pane loses focus during resize"] as const)("keeps keyboard focus usable through a narrow resize from %s", async origin => {
    restoreWidth = frameWidth(1000);
    mock.cap.mockImplementation(async (...args: unknown[]) => (args[2] as { key?: string })?.key === LAYOUT_KEY ? { value: "horizontal" } : {});
    await openRiver();
    await vi.waitFor(() => expect(root.querySelector(".river-view.across")).toBeTruthy());
    const across = need(button("Across"), "Across");
    const header = need(root.querySelector<HTMLButtonElement>('button[aria-label="Next day"]'), "Next day");
    const focused = origin === "header" ? header : across;
    focused.focus();
    expect(document.activeElement).toBe(focused);

    let widen: (() => void) | undefined;
    const focusState = vi.spyOn(document, "hasFocus").mockReturnValue(origin !== "unfocused pane");
    try {
      await act(() => {
        widen = frameWidth(400);
        if (origin === "pane loses focus during resize") focusState.mockReturnValue(false);
      });
      const whole = need(button("Show the whole day"), "Show the whole day");
      expect(across.isConnected).toBe(false);
      expect(document.activeElement).toBe(origin === "direction" ? whole : origin === "header" ? header : document.body);
      expect(root.querySelector(".river-view.across")).toBeNull();
    } finally {
      focusState.mockRestore();
      await act(() => widen?.());
    }
    expect(root.querySelector(".river-view.across")).toBeTruthy();
    expect(mock.cap.mock.calls.filter(([, action]) => action === "set")).toEqual([]);
  });

  it.each(["compact control", "header", "another pane"] as const)("keeps River keyboard focus usable when widening from %s", async origin => {
    restoreWidth = frameWidth(400);
    mock.cap.mockImplementation(async (...args: unknown[]) => (args[2] as { key?: string })?.key === LAYOUT_KEY ? { value: "horizontal" } : {});
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River tab").click());
    const whole = need(button("Show the whole day"), "Show the whole day");
    const header = need(root.querySelector<HTMLButtonElement>('button[aria-label="Next day"]'), "Next day");
    const focused = origin === "header" ? header : whole;
    focused.focus();
    expect(document.activeElement).toBe(focused);

    let narrow: (() => void) | undefined;
    const focusState = vi.spyOn(document, "hasFocus").mockReturnValue(origin !== "another pane");
    try {
      await act(() => { narrow = frameWidth(1000); });
      await vi.waitFor(() => expect(root.querySelector('.river-direction [aria-selected="true"]')?.textContent).toBe("Across"));
      expect(whole.isConnected).toBe(false);
      const expected = origin === "compact control" ? need(button("Across"), "Across") : origin === "header" ? header : document.body;
      expect(document.activeElement).toBe(expected);
      expect(mock.cap.mock.calls.filter(([, action]) => action === "set")).toEqual([]);
    } finally {
      focusState.mockRestore();
      await act(() => narrow?.());
    }
  });

  it.each(["island", "view tab", "search", "newer focus", "workspace", "unfocused pane"] as const)(
    "keeps focus owned by the current Schedule controls when River is turned off live (%s)",
    async origin => {
      restoreWidth = frameWidth(400);
      await act(async () => render(<App />, root));
      await vi.waitFor(() => expect(button("River")).toBeTruthy());
      await act(() => need(button("River"), "River tab").click());
      const island = need(root.querySelector<HTMLButtonElement>(".river-islands .river-isle"), "today's first island");
      const riverTab = need(button("River"), "River tab");
      const search = need(root.querySelector<HTMLInputElement>('input[aria-label="Search events"]'), "search field");
      const before = origin === "view tab" ? riverTab : origin === "search" ? search : island;
      before.focus();
      expect(document.activeElement).toBe(before);
      const focusState = origin === "unfocused pane" ? vi.spyOn(document, "hasFocus").mockReturnValue(false) : undefined;
      try {
        await act(() => {
          mock.settings = { labsRiver: false };
          need(mock.onSettings, "live settings listener")(mock.settings);
          if (origin === "newer focus") search.focus();
          if (origin === "workspace") {
            mock.workspace = "team:replacement";
            need(mock.onScope, "scope listener")({ key: "replacement", kind: "workspace" });
          }
        });
        await vi.waitFor(() => expect(button("Day")?.getAttribute("aria-selected")).toBe("true"));
        const selected = need(button("Day"), "fallback Day tab");
        expect(riverTab.isConnected).toBe(false);
        expect(island.isConnected).toBe(false);
        const expected = origin === "search" || origin === "newer focus" ? search
          : origin === "workspace" || origin === "unfocused pane" ? document.body : selected;
        expect(document.activeElement).toBe(expected);
      } finally {
        focusState?.mockRestore();
      }
    },
  );

  it("does not leave or refocus River when live settings turn it off and on before painting", async () => {
    restoreWidth = frameWidth(400);
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River tab").click());
    const island = need(root.querySelector<HTMLButtonElement>(".river-islands .river-isle"), "today's first island");
    island.focus();
    const settings = need(mock.onSettings, "live settings listener");
    await act(() => {
      settings({ labsRiver: false });
      settings({ labsRiver: true });
    });
    expect(button("River")?.getAttribute("aria-selected")).toBe("true");
    expect(island.isConnected).toBe(true);
    expect(document.activeElement).toBe(island);
  });

  it("in a narrow pane, shows just now and the next two islands first, runs down whatever was chosen, and plans from the whole day", async () => {
    mock.cap.mockImplementation(async (...args: unknown[]) => ((args[2] as { key?: string })?.key === LAYOUT_KEY ? { value: "horizontal" } : {}));
    restoreWidth = frameWidth(400);
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River").click());
    const islands = need(root.querySelector(".river-islands"), "next two islands");
    expect(islands.getAttribute("aria-label")).toBe("Next two islands");
    expect(islands.textContent).toContain("Now");
    expect(islands.textContent).toContain("45 minutes free before Design review");
    expect(islands.textContent).toContain("Design review and 1:1 with Ama overlap for 30 minutes");
    // Check-ins are not islands.
    expect(islands.textContent).not.toContain("Post check-in");
    expect(root.querySelector(".river-side")).toBeNull();
    expect(root.querySelector(".river-scroll")).toBeNull();

    // An island opens the usual dialog.
    await act(() => need([...islands.querySelectorAll("button")].find((b) => b.textContent?.includes("Design review")), "island").click());
    await vi.waitFor(() => expect(dialogTitle()).toBe("Design review"));
    await closeDialog();

    const whole = need(button("Show the whole day"), "Show the whole day");
    expect(whole.getAttribute("aria-expanded")).toBe("false");
    await act(() => whole.click());
    expect(button("Show only the next two islands")?.getAttribute("aria-expanded")).toBe("true");
    await vi.waitFor(() => expect(root.textContent).toContain("Write the release notes"));
    // Down the pane, and no direction to choose here.
    expect(root.querySelector(".river-view.across")).toBeNull();
    expect(root.querySelector(".river-direction")).toBeNull();
    await act(() => need(buttonStarting("Write the release notes"), "task").click());
    await act(async () => { need(buttonStarting("Plan here"), "Plan here").click(); });
    expect(mineUpdate).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(button("Undo")).toBeTruthy());
  });
});

describe("due dates as flags", () => {
  const sharedUpdate = vi.fn(async () => ({ seq: 1 }));
  const mineUpdate = vi.fn(async (id: string, value: unknown) => { mock.mine.push({ id, value, seq: 7 }); return { id, value, seq: 7 }; });
  const mineRemove = vi.fn(async () => {});
  const mineGet = vi.fn((id: string) => mock.mine.find((e) => e.id === id));

  beforeEach(() => {
    mock.shared = [
      { id: "standup", seq: 1, value: ev({ title: "Standup", start: at(9), end: at(9, 15) }) },
      { id: "review", seq: 1, value: ev({ title: "Design review", kind: "review", start: at(10, 15), end: at(11), attendees: [{ id: "u2", name: "Ama" }] }) },
      { id: "oneone", seq: 1, value: ev({ title: "1:1 with Ama", start: at(10, 30), end: at(11, 15), attendees: [{ id: "u2", name: "Ama" }] }) },
    ];
    mock.mine = [];
    for (const f of [sharedUpdate, mineUpdate, mineRemove, mineGet]) f.mockClear();
    mock.room.mockImplementation(async (name: string) => name === PRIVATE_ROOM
      ? { scope: { key: "private", label: { workspace: "Me" }, kind: "personal" }, status: "connected", close: vi.fn(), update: mineUpdate, remove: mineRemove, get: mineGet }
      : { scope: { key: "team", label: { workspace: "Team" }, kind: "workspace", self: host }, status: "connected", close: vi.fn(), update: sharedUpdate, remove: vi.fn(), get: vi.fn() });
    mock.call.mockImplementation(async (action: string) => action === "teamboard.tasks.list.v1"
      ? {
        board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] },
        tasks: [
          { id: "t1", title: "Write the release notes", due: "2024-02-05", columnId: "todo" },
          { id: "t2", title: "Ship the docs", due: "2024-02-05T15:00", columnId: "todo" },
          { id: "t3", title: "Budget review", due: "2024-02-07T11:00", columnId: "todo" },
          { id: "t4", title: "Finished one", due: "2024-02-05T12:00", columnId: "done" },
        ],
      }
      : Promise.reject(new Error("not here")));
  });

  const openRiver = async () => {
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River").click());
    await vi.waitFor(() => expect(root.querySelectorAll(".river-flag")).toHaveLength(2));
  };
  const flags = () => [...root.querySelectorAll<HTMLButtonElement>(".river-flag")];
  const flag = (title: string) => need(flags().find((f) => f.getAttribute("aria-label")?.startsWith(`Due: ${title}`)), `flag for ${title}`);

  it("does not drop an old River task drag after changing the day", async () => {
    await openRiver();
    const transfer = new Map<string, string>();
    const gesture = (name: string, target: HTMLElement) => {
      const e = new Event(evName(target, name), { bubbles: true, cancelable: true });
      Object.defineProperties(e, {
        clientY: { value: 120 },
        dataTransfer: { value: { setData: (type: string, value: string) => transfer.set(type, value), getData: (type: string) => transfer.get(type) } },
      });
      return target.dispatchEvent(e);
    };
    const task = () => need([...root.querySelectorAll<HTMLButtonElement>(".river-task-pick")].find(b => b.textContent?.includes("Ship the docs")), "task to drag");
    const pool = () => need(root.querySelector<HTMLElement>(".river-pool:not(.past)"), "current day's open water");
    await act(() => { gesture("DragStart", task()); });
    expect(transfer.get("text/plain")).toBe("board:t2");
    const next = need(root.querySelector<HTMLButtonElement>('button[aria-label="Next day"]'), "Next day");
    await act(() => next.click());
    expect(root.querySelector(".range")?.textContent).toContain("February 6");
    expect(task().textContent).toContain("Overdue");

    await act(() => { gesture("Drop", pool()); });
    expect(mineUpdate, "changing the day must retire the previous drag, including its old browser payload").not.toHaveBeenCalled();
    expect(sharedUpdate).not.toHaveBeenCalled();
    await act(() => { gesture("DragStart", task()); });
    await act(() => { gesture("Drop", pool()); });
    expect(mineUpdate).toHaveBeenCalledTimes(1);
    const [, saved] = need(mineUpdate.mock.calls[0], "current private plan");
    expect(saved).toMatchObject({ title: "Ship the docs", notes: PLANNED_NOTE });
    expect(new Date((saved as ScheduleEvent).start).getDate()).toBe(6);
    expect(sharedUpdate).not.toHaveBeenCalled();
  });

  it("retires a held task and its hover if the Tasks due source is hidden and shown again", async () => {
    await openRiver();
    const task = () => need([...root.querySelectorAll<HTMLButtonElement>(".river-task-pick")].find(b => b.textContent?.includes("Ship the docs")), "task to drag");
    const pool = () => need(root.querySelector<HTMLElement>(".river-pool:not(.past)"), "open water");
    const transfer = new Map<string, string>();
    const gesture = (name: string, target: HTMLElement) => {
      const e = new Event(evName(target, name), { bubbles: true, cancelable: true });
      Object.defineProperties(e, {
        clientY: { value: 120 },
        dataTransfer: { value: { setData: (type: string, value: string) => transfer.set(type, value), getData: (type: string) => transfer.get(type) } },
      });
      target.dispatchEvent(e);
    };
    await act(() => {
      gesture("DragStart", task());
      gesture("DragOver", pool());
    });
    expect(transfer.get("text/plain")).toBe("board:t2");
    expect(root.querySelector(".river-pool.over")).toBeTruthy();

    await pressRow("Tasks due");
    await vi.waitFor(() => expect(root.querySelector(".river-task-pick")).toBeNull());
    await pressRow("Tasks due");
    await vi.waitFor(() => expect(task()).toBeTruthy());
    const staleHighlight = root.querySelector(".river-pool.over, .river-channel.dragging");
    await act(() => { gesture("Drop", pool()); });
    expect(mineUpdate, "the old drag cannot place a task that has reappeared").not.toHaveBeenCalled();
    expect(sharedUpdate).not.toHaveBeenCalled();
    expect(staleHighlight).toBeNull();

    await act(() => { gesture("DragStart", task()); });
    await act(() => { gesture("Drop", pool()); });
    expect(mineUpdate).toHaveBeenCalledTimes(1);
    expect(mineUpdate.mock.calls[0]?.[1]).toMatchObject({ title: "Ship the docs", notes: PLANNED_NOTE });
    expect(sharedUpdate).not.toHaveBeenCalled();
  });

  it("stands the tasks due this day on the bank, at their time or at the end of the day, without breaking open water", async () => {
    await openRiver();
    // Only today's open tasks: not the one due on the 7th, not the finished one.
    expect(flags().map((f) => f.getAttribute("aria-label"))).toEqual([
      expect.stringMatching(/^Due: Ship the docs at 3(:00)?\s?PM$/),
      "Due: Write the release notes by the end of the day",
    ]);
    for (const f of flags()) {
      expect(f.tagName).toBe("BUTTON");
      expect(f.hasAttribute("disabled")).toBe(false);
      expect(f.getAttribute("aria-pressed")).toBe("false");
    }
    // Down the pane: 3 PM is 7 hours below 8 AM; a date alone sits at the end of the river, 6 PM.
    expect(flag("Ship the docs").style.top).toBe(`${7 * 60 * 1.2}px`);
    expect(flag("Write the release notes").style.top).toBe(`${10 * 60 * 1.2}px`);
    expect(flag("Write the release notes").classList.contains("eod")).toBe(true);
    // Not stones, and the water past a flag still reads as one stretch.
    expect([...root.querySelectorAll(".river-stone")].map((x) => x.textContent)).not.toContainEqual(expect.stringContaining("Ship the docs"));
    expect(root.textContent).toContain("6 hours 45 minutes free after 1:1 with Ama");
    // The list says the time it is due.
    expect(buttonStarting("Ship the docs")?.textContent).toMatch(/Due at 3(:00)?\s?PM/);
  });

  it("picks the flag's task for Plan here, from the keyboard too, and plans it as an Only me block", async () => {
    await openRiver();
    const f = flag("Ship the docs");
    f.focus();
    expect(document.activeElement).toBe(f);
    await act(() => f.click());
    expect(f.getAttribute("aria-pressed")).toBe("true");
    // The same pick as the list's.
    expect(need(buttonStarting("Ship the docs"), "task").getAttribute("aria-pressed")).toBe("true");
    const pool = need([...root.querySelectorAll(".river-pool")].find((p) => p.getAttribute("aria-label")?.startsWith("45 minutes free before Design review")), "pool");
    const here = need([...pool.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Plan here")), "Plan here");
    expect(here.textContent).toContain("Ship the docs");
    await act(async () => { here.click(); });
    expect(mineUpdate).toHaveBeenCalledTimes(1);
    expect(need(mineUpdate.mock.calls[0], "update")[1]).toMatchObject({ title: "Ship the docs", kind: "build", start: at(9, 30), end: at(10, 15), attendees: [], notes: PLANNED_NOTE });
    // Read-only: no event that is shared, and nothing on the Board, is changed.
    expect(sharedUpdate).not.toHaveBeenCalled();
    expect(mock.call.mock.calls.map((c) => c[0]).filter((a) => a !== "teamboard.tasks.list.v1" && String(a).startsWith("teamboard."))).toEqual([]);
    // Pressing it again lets the task go.
    await act(() => flag("Write the release notes").click());
    await act(() => flag("Write the release notes").click());
    expect(flags().every((x) => x.getAttribute("aria-pressed") === "false")).toBe(true);
    expect(buttonStarting("Plan here")).toBeUndefined();
  });

  it.each(["flag", "task list"] as const)("returns keyboard focus to the %s after planning", async origin => {
    await openRiver();
    const pick = origin === "flag" ? flag("Ship the docs") : need(buttonStarting("Ship the docs"), "task picker");
    pick.focus();
    await act(() => pick.click());
    const here = need(buttonStarting("Plan here"), "Plan here");
    here.focus();
    expect(document.activeElement).toBe(here);

    await act(async () => here.click());

    expect(buttonStarting("Plan here")).toBeUndefined();
    expect(document.activeElement).toBe(pick);
    expect(pick.getAttribute("aria-pressed")).toBe("false");
    expect(mineUpdate).toHaveBeenCalledTimes(1);
    expect(sharedUpdate).not.toHaveBeenCalled();
  });

  it("returns focus to the task list when its bank flag disappeared", async () => {
    await openRiver();
    const oldFlag = flag("Ship the docs");
    await act(() => oldFlag.click());
    await act(() => need(root.querySelector<HTMLButtonElement>('button[aria-label="Next day"]'), "Next day").click());
    expect(oldFlag.isConnected).toBe(false);
    const here = need(buttonStarting("Plan here"), "Plan here");
    here.focus();

    await act(async () => here.click());

    expect(document.activeElement).toBe(need(buttonStarting("Ship the docs"), "remaining task picker"));
    expect(mineUpdate).toHaveBeenCalledTimes(1);
    expect(sharedUpdate).not.toHaveBeenCalled();
  });

  it("does not move newer keyboard focus when a different control activates Plan here", async () => {
    await openRiver();
    await act(() => flag("Ship the docs").click());
    const here = need(buttonStarting("Plan here"), "Plan here");
    const next = need(root.querySelector<HTMLButtonElement>('button[aria-label="Next day"]'), "Next day");
    next.focus();

    await act(async () => here.click());

    expect(document.activeElement).toBe(next);
    expect(mineUpdate).toHaveBeenCalledTimes(1);
    expect(sharedUpdate).not.toHaveBeenCalled();
  });

  it("plans one private block when a person presses Plan here twice before it saves", async () => {
    await openRiver();
    let refuse!: (reason: Error) => void;
    mineUpdate.mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }));
    await act(() => flag("Ship the docs").click());
    const here = need(buttonStarting("Plan here"), "Plan here");
    await act(() => { here.click(); here.click(); });
    expect(mineUpdate).toHaveBeenCalledTimes(1);
    expect(sharedUpdate).not.toHaveBeenCalled();
    await act(async () => refuse(new Error("Private schedule unavailable")));
    await vi.waitFor(() => expect(root.textContent).toContain("Private schedule unavailable"));
    await act(() => flag("Ship the docs").click());
    await act(async () => need(buttonStarting("Plan here"), "Plan here").click());
    expect(mineUpdate).toHaveBeenCalledTimes(2);
    expect(mock.mine).toHaveLength(1);
    expect(sharedUpdate).not.toHaveBeenCalled();
  });

  it("shows a late River plan receipt only on the day it belongs to", async () => {
    await openRiver();
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => { finish = resolve; });
    mineUpdate.mockImplementationOnce(async (id, value) => {
      await waiting;
      mock.mine.push({ id, value, seq: 7 });
      return { id, value, seq: 7 };
    });
    const nav = (label: string) => need(root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`), label);
    try {
      await act(() => flag("Ship the docs").click());
      await act(() => need(buttonStarting("Plan here"), "Plan here").click());
      expect(mineUpdate).toHaveBeenCalledTimes(1);
      await act(() => nav("Next day").click());
      await act(async () => { finish(); await waiting; });
      expect(buttonStarting("Undo")).toBeUndefined();
      expect(mock.mine).toHaveLength(1);
      await act(() => nav("Previous day").click());
      expect(buttonStarting("Undo")).toBeDefined();
    } finally { finish(); }
  });

  it.each(["success", "refusal"] as const)("keeps a late River Undo %s off the next day", async outcome => {
    await openRiver();
    let finish!: () => void;
    const held = new Promise<void>((resolve, reject) => {
      finish = () => outcome === "success" ? resolve() : reject(new Error("Undo fixture refused"));
    });
    mineRemove.mockReturnValueOnce(held);
    const nav = (label: string) => need(root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`), label);
    await act(() => flag("Ship the docs").click());
    await act(async () => need(buttonStarting("Plan here"), "Plan here").click());
    await vi.waitFor(() => expect(button("Undo")).toBeTruthy());
    const id = need(mineUpdate.mock.calls[0], "private plan")[0];
    await act(() => need(button("Undo"), "Undo").click());
    expect(mineRemove).toHaveBeenCalledExactlyOnceWith(id, { ifSeq: 7 });
    await act(() => nav("Next day").click());
    await act(async () => { finish(); await held.catch(() => {}); });
    expect(root.textContent).not.toContain(outcome === "success" ? "back off the river" : "Undo fixture refused");
    expect(button("Undo")).toBeUndefined();
    await act(() => nav("Previous day").click());
    expect(Boolean(button("Undo"))).toBe(outcome === "refusal");
    expect(sharedUpdate).not.toHaveBeenCalled();
  });

  it("stands on the bank across the pane too", async () => {
    await openRiver();
    const across = need([...root.querySelectorAll<HTMLButtonElement>(".river-direction [role=tab]")].find((b) => b.textContent === "Across"), "Across");
    await act(() => across.click());
    expect(root.querySelector(".river-view.across")).toBeTruthy();
    expect(flag("Ship the docs").style.left).toBe(`${7 * 60 * 2}px`);
    expect(flag("Ship the docs").style.top).toBe("");
    expect(flag("Write the release notes").style.left).toBe(`${10 * 60 * 2}px`);
    await act(() => flag("Ship the docs").click());
    await act(async () => { need(buttonStarting("Plan here"), "Plan here").click(); });
    expect(need(mineUpdate.mock.calls[0], "update")[1]).toMatchObject({ title: "Ship the docs" });
  });
});

describe("the River on its own", () => {
  const occ = (id: string, value: ScheduleEvent): Occurrence => ({ id, eventId: id, value, day: "2024-02-05", repeating: false, private: false, readOnly: false });
  const task = { id: "board:t1", title: "Write the release notes", due: "2024-02-05", when: "due" as const, open: { app: "dev.mini.teamboard", view: "main" } };
  const props = (o: Partial<Parameters<typeof River>[0]> = {}): Parameters<typeof River>[0] => ({
    day: new Date(2024, 1, 5).getTime(), entries: [occ("r", ev({ title: "Design review", start: at(13), end: at(14) }))], tasks: [task], tasksNote: null,
    now: at(9, 30), hour12: true, cannotPlan: null, onlyMe: true, planned: null,
    onOpen: vi.fn(), onOpenTask: vi.fn(), onPlan: vi.fn(), onUndo: vi.fn(), onDismissPlanned: vi.fn(), ...o,
  });

  it("plans where a task is dropped, from the quarter hour, for an hour", async () => {
    const p = props();
    await act(async () => render(<River {...p} />, root));
    const pick = buttonStarting("Write the release notes")!;
    const start = new Event(evName(pick, "DragStart"), { bubbles: true });
    await act(() => { pick.dispatchEvent(start); });
    const pool = [...root.querySelectorAll<HTMLElement>(".river-pool")].find((x) => x.getAttribute("aria-label")?.includes("before Design review"))!;
    const drop = new Event(evName(pool, "Drop"), { bubbles: true, cancelable: true });
    // The pool is drawn from 8 AM; a drop 3 hours 40 minutes down it is 11:40, so the block starts at 11:30.
    Object.defineProperty(drop, "clientY", { value: (3 * 60 + 40) * 1.2 });
    await act(() => { pool.dispatchEvent(drop); });
    expect(p.onPlan).toHaveBeenCalledExactlyOnceWith(task, { from: 11 * 60 + 30, to: 12 * 60 + 30 });
  });

  it("does not plan the previous River task after selecting another one", async () => {
    const second = { ...task, id: "board:t2", title: "Review launch notes" };
    const p = props({ tasks: [task, second] });
    await act(() => render(<River {...p} />, root));
    await act(() => need(buttonStarting("Write the release notes"), "first task").click());
    const oldPlan = need(buttonStarting("Plan here"), "previous Plan here");
    await act(() => {
      need(buttonStarting("Review launch notes"), "second task").click();
      oldPlan.click();
    });
    expect(p.onPlan).not.toHaveBeenCalled();
    const current = need(buttonStarting("Plan here"), "current Plan here");
    await act(() => { current.click(); current.click(); });
    expect(p.onPlan).toHaveBeenCalledExactlyOnceWith(second, expect.anything());
  });

  it("says a planned block is Only me only where there is an Only me room to put it in", async () => {
    await act(async () => render(<River {...props()} />, root));
    expect(root.querySelector(".river-hint")?.textContent).toContain("It becomes an Only me block on this device");
    await act(async () => render(<River {...props({ onlyMe: false })} />, root));
    const hint = root.querySelector(".river-hint")?.textContent ?? "";
    expect(hint).toContain("It becomes a block on this schedule, which stays on this device; nobody is invited or told.");
    expect(hint).not.toContain("Only me");
  });

  it("opens an event from its stone and never plans on a day that has passed", async () => {
    const p = props({ cannotPlan: "This day has passed, so nothing can be planned on it.", now: at(9, 30) + 86_400_000 });
    await act(async () => render(<River {...p} />, root));
    expect(root.textContent).toContain("This day has passed");
    expect(buttonStarting("Write the release notes")!.hasAttribute("disabled")).toBe(true);
    expect(buttonStarting("Plan here")).toBeUndefined();
    // Its flag can still be reached and read, but picks nothing on a day that has passed.
    const flag = need(root.querySelector<HTMLButtonElement>(".river-flag"), "flag");
    expect(flag.getAttribute("aria-label")).toBe("Due: Write the release notes by the end of the day");
    expect(flag.getAttribute("aria-disabled")).toBe("true");
    expect(flag.hasAttribute("disabled")).toBe(false);
    await act(() => flag.click());
    expect(flag.getAttribute("aria-pressed")).toBe("false");
    expect(buttonStarting("Plan here")).toBeUndefined();
    expect(root.querySelector(".river-now")).toBeNull();
    await act(() => buttonStarting("Design review")!.click());
    expect(p.onOpen).toHaveBeenCalledTimes(1);
  });

  it("names why there is nothing to plan, and says nothing more than the words on an empty day", async () => {
    await act(async () => render(<River {...props({ entries: [], tasks: [], tasksNote: "Board is not installed here, so there are no tasks to plan." })} />, root));
    expect(root.textContent).toContain("Board is not installed here");
    expect(root.textContent).toContain("8 hours 30 minutes free, nothing planned");
  });

  it("across, plans where a task is dropped from the left of the pool", async () => {
    const p = props({ layout: "horizontal", onLayout: vi.fn() });
    await act(async () => render(<River {...p} />, root));
    expect(root.querySelector(".river-view.across")).toBeTruthy();
    const pick = need(buttonStarting("Write the release notes"), "task");
    await act(() => { pick.dispatchEvent(new Event(evName(pick, "DragStart"), { bubbles: true })); });
    const pool = need([...root.querySelectorAll<HTMLElement>(".river-pool")].find((x) => x.getAttribute("aria-label")?.includes("before Design review")), "pool");
    const drop = new Event(evName(pool, "Drop"), { bubbles: true, cancelable: true });
    // Across, an hour is 120px: a drop 3 hours 40 minutes along is 11:40, so the block starts at 11:30.
    Object.defineProperty(drop, "clientX", { value: (3 * 60 + 40) * 2 });
    Object.defineProperty(drop, "clientY", { value: 0 });
    await act(() => { pool.dispatchEvent(drop); });
    expect(p.onPlan).toHaveBeenCalledExactlyOnceWith(task, { from: 11 * 60 + 30, to: 12 * 60 + 30 });
  });

  it("chooses the direction from the keyboard", async () => {
    const onLayout = vi.fn();
    await act(async () => render(<River {...props({ onLayout })} />, root));
    const list = need(root.querySelector<HTMLElement>(".river-direction [role=tablist]"), "direction");
    expect(list.getAttribute("aria-label")).toBe("Which way the river runs");
    const down = need(list.querySelector<HTMLButtonElement>("[aria-selected=true]"), "selected");
    expect(down.textContent).toBe("Down");
    await act(() => { down.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(onLayout).toHaveBeenCalledWith("horizontal");
  });

  it("opens a check-in from its buoy and keeps it out of the stones", async () => {
    const ping = occ("ping", ev({ title: "Post check-in", start: at(12, 30), end: at(12, 35) }));
    const p = props({ entries: [...props().entries, ping] });
    await act(async () => render(<River {...p} />, root));
    expect(root.querySelectorAll(".river-stone")).toHaveLength(1);
    const buoy = need(root.querySelector<HTMLButtonElement>(".river-buoy"), "buoy");
    expect(buoy.getAttribute("aria-label")).toContain("Check-in: Post check-in at 12:30");
    expect(buoy.getAttribute("aria-label")).toContain("5 minutes");
    await act(() => buoy.click());
    expect(p.onOpen).toHaveBeenCalledExactlyOnceWith(ping);
  });
});
