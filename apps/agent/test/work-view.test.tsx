// @vitest-environment happy-dom
// The Work page: a report waiting for the owner's yes is shown in full, as it will be posted, and Post report posts exactly
// what the owner then sees in the box (edited or not), never a report they were not shown.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BotAddress } from "@mini/types";
import type { WorkTask } from "../src/core/work";
import { scheduleQueueKey, type ScheduledRun } from "../src/core/schedule-queue";
import { Controller, type UiState } from "../src/ui/controller";
import { ControllerWork, type WorkUiHost } from "../src/ui/controllerWork";
import type { Conversation } from "../src/core/types";
import { BotWorkSettings, WorkRulesEditor, WorkView } from "../src/ui/WorkView";
/** `v`, or a failed test when it is missing. */
const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

const BOT = "bot:usr_me/b1" as BotAddress;

function task(o: Partial<WorkTask> = {}): WorkTask {
  return {
    id: "t1", title: "Check the release notes", notes: "", assignee: BOT, assignedBy: "user:usr_c", assignedByName: "Cara", trust: "trusted",
    workspaceId: "ws1", projectId: null, column: "doing", depth: 0,
    work: { state: "waiting_owner", wait: "result", host: "h1", claimedAt: 1, error: "Its report waits for the bot's owner to let it go.", held: { run: "run_1", hash: "x" } },
    bot: { address: BOT, name: "Triage", acceptsFrom: "team", workspaceId: "ws1" }, ...o,
  };
}

function page(t: WorkTask, held?: string, scheduled: ScheduledRun[] = [], readScheduled?: () => Promise<ScheduledRun[]>) {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const workAct = vi.fn(async () => ({ outcome: "done" as const }));
  let waiting = [...scheduled];
  const startScheduledRun = vi.fn(async (_bot: string, id: string) => { waiting = waiting.filter((r) => r.id !== id); return true; });
  const dismissScheduledRun = vi.fn(async (_bot: string, id: string) => { waiting = waiting.filter((r) => r.id !== id); return true; });
  const c = { loadWork: async () => {}, workAct, scheduledRuns: async () => ({ runs: readScheduled ? await readScheduled() : waiting, incomplete: false }), startScheduledRun, dismissScheduledRun, state: { convs: [{ id: "b1", title: "Triage", bot: true }] } } as unknown as Controller;
  // The page draws each bot's avatar in its state, which it reads from the view's sessions and runs.
  const s = {
    convs: [{ id: "b1", title: "Triage", bot: true }],
    sessions: {},
    runs: {},
    work: { loading: false, team: true, bots: [{ id: "b1", title: "Triage", address: BOT, registered: true, tasks: [t], ...(held !== undefined ? { held: { [t.id]: held } } : {}) }] },
  } as unknown as UiState;
  act(() => render(<WorkView c={c} s={s} />, root));
  const recover = (next: WorkTask, body?: string) => {
    const row = s.work!.bots[0]!;
    const nextState = { ...s, work: { ...s.work!, bots: [{ ...row, tasks: [next], held: body === undefined ? {} : { [next.id]: body } }] } };
    act(() => render(<WorkView c={c} s={nextState} />, root));
  };
  const replaceBot = () => {
    const convs = s.convs.map(bot => ({ ...bot, id: "b2", title: "Replacement" }));
    c.state.convs = convs;
    act(() => render(<WorkView c={c} s={{ ...s, convs }} />, root));
  };
  return { root, workAct, startScheduledRun, dismissScheduledRun, recover, replaceBot };
}

const button = (root: HTMLElement, label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);

afterEach(() => { document.body.innerHTML = ""; });

it.each(["healthy waiting run", "healthy empty queue"] as const)(
  "keeps independent local bot schedule reads available after one fails: %s", async scenario => {
    const root = document.body.appendChild(document.createElement("div"));
    const due = Date.now();
    const row = (botId: string, title: string): ScheduledRun => ({ id: "same-trigger@" + due, botId, triggerId: "same-trigger",
      label: title, scheduledAt: due, queuedAt: due });
    const a = row("b1", "Recovered scheduled check"), b = row("b2", "Confirmed scheduled check");
    const convs = [{ id: "b1", title: "First bot", bot: true }, { id: "b2", title: "Second bot", bot: true }];
    const state = { convs, sessions: {}, runs: {}, work: { loading: false, team: false, bots: [] } } as unknown as UiState;
    let phase: "partial" | "recover" | "unavailable" = "partial";
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const get = vi.fn(async (key: string) => {
      if (phase === "unavailable") throw Error("Fixture local read unavailable");
      if (key === scheduleQueueKey("b1")) {
        if (phase === "partial") throw Error("Fixture first bot unreadable");
        await held;
        return [a];
      }
      if (key === scheduleQueueKey("b2")) return scenario === "healthy waiting run" ? [b] : undefined;
      throw Error("Unexpected local read");
    });
    const start = vi.fn(), dismiss = vi.fn(), portalWork = vi.fn(async () => {});
    const c = { state, store: { kv: { get } }, startScheduledRun: start, dismissScheduledRun: dismiss,
      loadWork: portalWork } as unknown as Controller;
    c.scheduledRuns = () => Controller.prototype.scheduledRuns.call(c);
    const list = () => must(root.querySelector<HTMLElement>('[aria-label="Scheduled runs waiting for you"]'));
    const text = () => list().textContent ?? "";
    try {
      await act(() => render(<WorkView c={c} s={state} />, root));
      const partial = await vi.waitFor(() => must(list().querySelector('[role="alert"]')));
      expect(partial?.textContent).toBe("Some scheduled runs could not be checked. Only checked runs are shown.");
      expect(text()).not.toContain("No scheduled runs are waiting.");
      expect(text()).not.toContain(a.label);
      expect(list().querySelector("header .pill")).toBeNull();
      if (scenario === "healthy waiting run") {
        expect(text()).toContain(b.label);
        expect(must(button(list(), "Start")).disabled).toBe(false);
        expect(must(button(list(), "Dismiss")).disabled).toBe(false);
      }
      expect(get.mock.calls.map(([key]) => key)).toEqual([scheduleQueueKey("b1"), scheduleQueueKey("b2")]);

      phase = "recover";
      const retry = must(button(list(), "Retry scheduled runs"));
      await act(() => { retry.click(); retry.click(); });
      expect(list().querySelector('[role="status"]')?.textContent).toBe("Checking scheduled runs…");
      if (scenario === "healthy waiting run") expect(must(button(list(), "Start")).disabled).toBe(true);
      expect(get).toHaveBeenCalledTimes(3);
      await act(async () => { release(); await held; });
      await vi.waitFor(() => expect(text()).toContain(a.label));
      if (scenario === "healthy waiting run") expect(text()).toContain(b.label);
      expect(list().querySelector('[role="alert"]')).toBeNull();
      expect(get.mock.calls.map(([key]) => key)).toEqual([scheduleQueueKey("b1"), scheduleQueueKey("b2"),
        scheduleQueueKey("b1"), scheduleQueueKey("b2")]);

      phase = "unavailable";
      await act(async () => { must(button(list(), "Check scheduled runs")).click(); });
      await vi.waitFor(() => expect(list().querySelector('[role="alert"]')?.textContent).toBe("Could not load scheduled runs."));
      expect(text()).not.toContain(a.label);
      expect(text()).not.toContain(b.label);
      expect(text()).not.toContain("No scheduled runs are waiting.");
      expect(button(list(), "Start")).toBeUndefined();
      expect(get).toHaveBeenCalledTimes(6);
      expect(start).not.toHaveBeenCalled();
      expect(dismiss).not.toHaveBeenCalled();
      expect(portalWork).toHaveBeenCalledTimes(1);
    } finally { release(); await act(() => render(null, root)); root.remove(); }
  },
);

describe("Bot Studio work settings", () => {
  function settings() {
    const root = document.createElement("div");
    document.body.append(root);
    const setBotTakesWork = vi.fn(async (_bot: string, _on: boolean, _from: string) => {});
    const setBotMayAssign = vi.fn(async (_bot: string, _on: boolean) => {});
    const c = { workTeam: () => true, setBotTakesWork, setBotMayAssign } as unknown as Controller;
    const show = (id: string) => act(() => render(<BotWorkSettings c={c} conv={{ id, title: id, botTakesWork: true, botAcceptsFrom: "owner" } as Conversation} />, root));
    show("Scout");
    const select = () => root.querySelector("select")!;
    const changeAudience = (value: string) => {
      select().value = value;
      select().dispatchEvent(new Event("change", { bubbles: true }));
    };
    return { root, show, select, changeAudience, setBotTakesWork, setBotMayAssign };
  }

  it("keeps the saved audience after a refusal and uses it for the next action", async () => {
    const { root, select, changeAudience, setBotTakesWork } = settings();
    setBotTakesWork.mockRejectedValueOnce(new Error("Not available"));
    await act(() => changeAudience("org"));
    await vi.waitFor(() => expect(root.textContent).toContain("Not saved: Not available"));
    expect(select().value).toBe("owner");
    await act(() => root.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(setBotTakesWork.mock.calls).toEqual([["Scout", true, "org"], ["Scout", false, "owner"]]);
  });

  it("does not change delegation while registration is pending or show its result on another bot", async () => {
    const { root, show, changeAudience, setBotTakesWork, setBotMayAssign } = settings();
    let finish!: () => void;
    setBotTakesWork.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    try {
      await act(() => {
        changeAudience("team");
        root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]!.click();
      });
      expect(setBotTakesWork).toHaveBeenCalledExactlyOnceWith("Scout", true, "team");
      expect(setBotMayAssign).not.toHaveBeenCalled();
      show("Reader");
    } finally { await act(() => finish()); }
    expect(root.textContent).not.toContain("Registered:");
  });
});

it("offers a read-only retry when the first team queue load fails", async () => {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const convs = [{ id: "b1", title: "Triage", bot: true }];
  let state = { convs, sessions: {}, runs: {}, work: { team: true, loading: false, bots: [], error: "Team queue is unavailable." } } as unknown as UiState;
  const workAct = vi.fn();
  const row = { id: "b1", title: "Triage", registered: true, tasks: [task()] };
  const loadWork = vi.fn(async () => {});
  const c = { loadWork, workAct, scheduledRuns: async () => ({ runs: [], incomplete: false }), state } as unknown as Controller;
  const show = () => render(<WorkView c={c} s={state} />, root);
  await act(show);
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("Team queue is unavailable.");
  expect(root.textContent).not.toContain("No bots yet");

  loadWork.mockImplementationOnce(async () => {
    state = { ...state, work: { team: true, loading: false, bots: [row] } };
    show();
  });
  loadWork.mockClear();
  await act(() => must(button(root, "Check now"), "Check now").click());
  expect(loadWork).toHaveBeenCalledTimes(1);
  expect(workAct).not.toHaveBeenCalled();
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(root.textContent).toContain(must(row.tasks[0], "the first task").title);
});

it.each(["failed", "missing list", "invalid row"])("keeps the work queue while bot registration is unconfirmed (%s)", async (caseName) => {
  const root = document.createElement("div");
  document.body.append(root);
  const state = {
    convs: [{ id: "b1", title: "Triage", bot: true }, { id: "b2", title: "Planner", bot: true }],
    sessions: {}, runs: {},
  } as unknown as UiState;
  let directory: unknown = caseName === "failed" ? new Error("Synthetic directory read failed")
    : caseName === "missing list" ? { bots: null } : { bots: [null] };
  const request = vi.fn(async (account: string, method: string, path: string) => {
    if (account !== "fixture" || method !== "GET") throw new Error("Expected a read of fixture data");
    if (path === "orgs/team/work?owner=me") return { tasks: [task({ work: undefined })] };
    if (path !== "orgs/team/bots/members") throw new Error("Unexpected fixture path");
    if (directory instanceof Error) throw directory;
    return directory;
  });
  const work = new ControllerWork({
    state, disposed: false, set: (patch: Partial<UiState>) => Object.assign(state, patch),
    mini: {
      collab: { scope: () => ({ kind: "workspace", workspaceId: "ws1", orgId: "team", account: "fixture", role: "member", self: { id: "usr_me" } }) },
      portal: { request },
    },
    store: { getConversation: async () => undefined },
    platform: { store: { get: async () => undefined } },
  } as unknown as WorkUiHost);
  const workAct = vi.fn();
  const c = {
    state, workAct, scheduledRuns: async () => ({ runs: [], incomplete: false }),
    loadWork: async () => { await work.load(); show(); },
  } as unknown as Controller;
  const show = () => render(<WorkView c={c} s={state} />, root);
  const triage = () => must(root.querySelector('[aria-label="Triage: work"]'), "Triage section");
  const planner = () => must(root.querySelector('[aria-label="Planner: work"]'), "Planner section");
  const expectedReads = [
    ["fixture", "GET", "orgs/team/work?owner=me", undefined],
    ["fixture", "GET", "orgs/team/bots/members", undefined],
  ];
  try {
    await act(async () => show());
    await vi.waitFor(() => expect(root.textContent).toContain("Check the release notes"));
    expect(request.mock.calls).toEqual(expectedReads);
    expect(triage().textContent).toContain("Work registration not confirmed");
    expect(planner().textContent).toContain("Work registration not confirmed");
    expect(planner().textContent).toContain("No open tasks.");
    expect(root.textContent).not.toContain("Does not take work");
    expect(root.textContent).not.toContain("Turn on Can take work");

    directory = { bots: [{ address: BOT, name: "Triage", acceptsFrom: "team", mine: true }] };
    await act(() => must(button(root, "Check now"), "existing refresh").click());
    await vi.waitFor(() => expect(triage().textContent).toContain("Takes work"));
    expect(triage().textContent).toContain("Check the release notes");
    expect(planner().textContent).toContain("Does not take work");
    expect(root.textContent).not.toContain("Work registration not confirmed");
    expect(request.mock.calls).toEqual([...expectedReads, ...expectedReads]);
    expect(workAct).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

describe("the Work page's scheduled runs", () => {
  it("loads the replacement bot's queue even when the bot count is unchanged", async () => {
    const old: ScheduledRun = { id: "old", botId: "b1", triggerId: "daily", label: "Old bot check", scheduledAt: 1, queuedAt: 1 };
    const next: ScheduledRun = { ...old, id: "new", botId: "b2", label: "Current bot check" };
    let release!: (rows: ScheduledRun[]) => void;
    const read = vi.fn<() => Promise<ScheduledRun[]>>().mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValue([next]);
    const { root, replaceBot, startScheduledRun } = page(task(), undefined, [], read);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    replaceBot();
    await act(() => release([old]));
    await vi.waitFor(() => expect(root.textContent).toContain("Current bot check"));
    expect(root.textContent).not.toContain("Old bot check");
    await act(() => button(root, "Start")!.click());
    expect(startScheduledRun).toHaveBeenCalledExactlyOnceWith("b2", "new");
  });

  it("ignores the old scheduled action's failure and does not reload after its list was replaced", async () => {
    const old: ScheduledRun = { id: "old", botId: "b1", triggerId: "daily", label: "Old bot check", scheduledAt: 1, queuedAt: 1 };
    const next: ScheduledRun = { ...old, id: "new", botId: "b2", label: "Current bot check" };
    const read = vi.fn<() => Promise<ScheduledRun[]>>().mockResolvedValueOnce([old]).mockResolvedValue([next]);
    const { root, replaceBot, startScheduledRun, dismissScheduledRun } = page(task(), undefined, [], read);
    let fail!: (error: Error) => void;
    startScheduledRun.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    await vi.waitFor(() => expect(button(root, "Start")?.disabled).toBe(false));
    await act(() => button(root, "Start")!.click());
    expect(startScheduledRun).toHaveBeenCalledExactlyOnceWith("b1", "old");
    replaceBot();
    await vi.waitFor(() => expect(root.textContent).toContain("Current bot check"));
    await act(async () => { fail(new Error("The older run was refused")); });
    expect(root.textContent).not.toContain("The older run was refused");
    expect(root.textContent).not.toContain("Old bot check");
    expect(read).toHaveBeenCalledTimes(2);
    expect(button(root, "Start")?.disabled).toBe(false);
    expect(dismissScheduledRun).not.toHaveBeenCalled();
  });

  it("does not dismiss a scheduled run while its Start action is pending", async () => {
    const due = Date.now() - 60_000;
    const run: ScheduledRun = { id: `daily@${due}`, botId: "b1", triggerId: "daily", label: "Daily check", scheduledAt: due, queuedAt: due };
    const { root, startScheduledRun, dismissScheduledRun } = page(task(), undefined, [run]);
    let release!: () => void;
    startScheduledRun.mockImplementationOnce(() => new Promise<boolean>(resolve => { release = () => resolve(false); }));
    await vi.waitFor(() => expect(button(root, "Start")).toBeDefined());
    const start = button(root, "Start")!, dismiss = button(root, "Dismiss")!;
    await act(() => { start.click(); dismiss.click(); start.click(); });
    try {
      expect(startScheduledRun).toHaveBeenCalledExactlyOnceWith("b1", run.id);
      expect(dismissScheduledRun).not.toHaveBeenCalled();
      expect(start.disabled).toBe(true);
      expect(dismiss.disabled).toBe(true);
    } finally { await act(() => release()); }
    await vi.waitFor(() => expect(button(root, "Dismiss")?.disabled).toBe(false));
    await act(() => { button(root, "Dismiss")!.click(); });
    expect(dismissScheduledRun).toHaveBeenCalledExactlyOnceWith("b1", run.id);
  });

  it.each(["Start", "Dismiss"])("explains an unconfirmed %s even if the run leaves the waiting list", async (action) => {
    const due = Date.now() - 60_000;
    const run: ScheduledRun = { id: `daily@${due}`, botId: "b1", triggerId: "daily", label: "Daily check", scheduledAt: due, queuedAt: due };
    const { root, startScheduledRun, dismissScheduledRun } = page(task(), undefined, [run]);
    const actOnRun = action === "Start" ? startScheduledRun : dismissScheduledRun;
    const removeFromQueue = actOnRun.getMockImplementation()!;
    actOnRun.mockImplementationOnce(async (bot, id) => {
      await removeFromQueue(bot, id);
      return false;
    });
    await vi.waitFor(() => expect(button(root, action)).toBeDefined());
    await act(() => { button(root, action)!.click(); });
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent ?? "").toContain(`Could not confirm ${action.toLowerCase()} for “Daily check”`));
    expect(button(root, "Start")).toBeUndefined();
    expect(button(root, "Dismiss")).toBeUndefined();
    expect(actOnRun).toHaveBeenCalledExactlyOnceWith("b1", run.id);
  });

  it("offers a read-only retry when the scheduled queue could not be loaded", async () => {
    const due = Date.now() - 60_000;
    const run: ScheduledRun = { id: `daily@${due}`, botId: "b1", triggerId: "daily", label: "Daily check", scheduledAt: due, queuedAt: due };
    const read = vi.fn<() => Promise<ScheduledRun[]>>()
      .mockRejectedValueOnce(new Error("Fixture queue read failed"))
      .mockResolvedValueOnce([run]);
    const { root, startScheduledRun, dismissScheduledRun } = page(task(), undefined, [run], read);
    const queue = () => root.querySelector('[aria-label="Scheduled runs waiting for you"]');
    await vi.waitFor(() => expect(queue()?.textContent ?? "").toContain("Could not load scheduled runs"));
    expect(button(root, "Start")).toBeUndefined();
    expect(button(root, "Dismiss")).toBeUndefined();
    await act(() => { button(root, "Retry scheduled runs")!.click(); });
    await vi.waitFor(() => expect(queue()?.textContent ?? "").toContain("Daily check"));
    expect(queue()?.textContent).not.toContain("Could not load");
    expect(button(root, "Start")?.disabled).toBe(false);
    expect(read).toHaveBeenCalledTimes(2);
    expect(startScheduledRun).not.toHaveBeenCalled();
    expect(dismissScheduledRun).not.toHaveBeenCalled();
  });

  it.each(["keep", "move", "replace roster"] as const)("holds read-only scheduled retry focus: %s", async mode => {
    let finish!: (rows: ScheduledRun[]) => void;
    let refuse!: (error: Error) => void;
    const read = vi.fn<() => Promise<ScheduledRun[]>>().mockResolvedValue([])
      .mockRejectedValueOnce(new Error("First queue read failed"))
      .mockImplementationOnce(() => new Promise((_yes, no) => { refuse = no; }))
      .mockImplementationOnce(() => new Promise(yes => { finish = yes; }));
    const { root, startScheduledRun, dismissScheduledRun, replaceBot } = page(task(), undefined, [], read);
    const outside = document.body.appendChild(document.createElement("button"));
    try {
      const retry = await vi.waitFor(() => must(button(root, "Retry scheduled runs")));
      retry.focus();
      await act(() => { retry.click(); retry.click(); });
      expect(document.activeElement).toBe(retry);
      expect(retry.getAttribute("aria-busy")).toBe("true");
      expect(read).toHaveBeenCalledTimes(2);
      await act(async () => { refuse(new Error("Queue still unavailable")); });
      await vi.waitFor(() => expect(retry.getAttribute("aria-busy")).not.toBe("true"));
      expect(button(root, "Retry scheduled runs")).toBe(retry);
      expect(document.activeElement).toBe(retry);

      await act(() => retry.click());
      expect(read).toHaveBeenCalledTimes(3);
      if (mode !== "keep") outside.focus();
      if (mode === "replace roster") {
        replaceBot();
        await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(4));
      }
      await act(async () => { finish([]); });
      const check = await vi.waitFor(() => must(button(root, "Check scheduled runs")));
      expect(document.activeElement).toBe(mode === "keep" ? check : outside);
      expect(read).toHaveBeenCalledTimes(mode === "replace roster" ? 4 : 3);
      expect(startScheduledRun).not.toHaveBeenCalled();
      expect(dismissScheduledRun).not.toHaveBeenCalled();
    } finally { outside.remove(); }
  });

  it("can find a newly waiting run without closing an initially empty Work page", async () => {
    const due = Date.now() - 60_000;
    const run: ScheduledRun = { id: `daily@${due}`, botId: "b1", triggerId: "daily", label: "Daily check", scheduledAt: due, queuedAt: due };
    let finish!: (rows: ScheduledRun[]) => void;
    const read = vi.fn<() => Promise<ScheduledRun[]>>()
      .mockResolvedValueOnce([])
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { root, startScheduledRun, dismissScheduledRun } = page(task(), undefined, [], read);
    const queue = () => root.querySelector('[aria-label="Scheduled runs waiting for you"]');
    await vi.waitFor(() => expect(queue()?.textContent ?? "").toContain("No scheduled runs are waiting."));
    await act(() => { button(root, "Check scheduled runs")!.click(); });
    expect(queue()?.textContent).toContain("Checking scheduled runs");
    expect(queue()?.textContent).not.toContain("No scheduled runs are waiting.");
    expect(button(root, "Check scheduled runs")?.disabled).toBe(true);
    expect(button(root, "Start")).toBeUndefined();
    await act(() => { finish([run]); });
    await vi.waitFor(() => expect(queue()?.textContent).toContain("Daily check"));
    expect(button(root, "Start")?.disabled).toBe(false);
    expect(read).toHaveBeenCalledTimes(2);
    expect(startScheduledRun).not.toHaveBeenCalled();
    expect(dismissScheduledRun).not.toHaveBeenCalled();
  });

  it("lists a bot's schedules that wait for the owner, and starts or drops each from there", async () => {
    const due = Date.now() - 60_000;
    const runs: ScheduledRun[] = [
      { id: `daily@${due}`, botId: "b1", triggerId: "daily", label: "Daily check", scheduledAt: due, queuedAt: due },
      { id: `weekly@${due}`, botId: "b1", triggerId: "weekly", label: "Weekly sweep", scheduledAt: due, queuedAt: due },
    ];
    const { root, startScheduledRun, dismissScheduledRun } = page(task(), undefined, runs);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const list = root.querySelector('[aria-label="Scheduled runs waiting for you"]')!;
    expect(list.textContent).toContain("Daily check");
    expect(list.textContent).toContain("Weekly sweep");
    await act(async () => { [...list.querySelectorAll("button")].find((b) => b.textContent === "Start")!.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(startScheduledRun).toHaveBeenCalledWith("b1", `daily@${due}`);
    await act(async () => { [...root.querySelector('[aria-label="Scheduled runs waiting for you"]')!.querySelectorAll("button")].find((b) => b.textContent === "Dismiss")!.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(dismissScheduledRun).toHaveBeenCalledWith("b1", `weekly@${due}`);
    expect(root.querySelector('[aria-label="Scheduled runs waiting for you"]')?.textContent).toContain("No scheduled runs are waiting.");
    expect(button(root, "Check scheduled runs")?.disabled).toBe(false);
  });
});

describe("the Work page's held report", () => {
  it("shows the whole report as it will be posted, and posts exactly what the box holds", async () => {
    const report = "Checked: the notes are fine.\n\nOne link is broken (line 12).";
    const { root, workAct } = page(task(), report);
    const box = root.querySelector("textarea")!;
    expect(box.value).toBe(report);
    expect(box.maxLength).toBe(4000);
    // as shown
    await act(async () => { must(button(root, "Post report")).click(); });
    expect(workAct).toHaveBeenLastCalledWith("post", "t1", report, { run: "run_1", hash: "x" });
    // edited by the owner first
    const edited = "Checked: the notes are fine.";
    await act(async () => {
      box.value = edited;
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { button(root, "Post report")!.click(); });
    expect(workAct).toHaveBeenLastCalledWith("post", "t1", edited, { run: "run_1", hash: "x" });
  });

  it("does not put an earlier posting refusal under a newer report", async () => {
    const initial = task();
    const { root, workAct, recover } = page(initial, "Original report");
    let fail!: (reason: Error) => void;
    workAct.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    const box = root.querySelector("textarea")!;
    await act(() => {
      box.value = "My private edits";
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => { button(root, "Post report")!.click(); });
    const next = task({ work: { ...initial.work!, held: { run: "run_2", hash: "y" } } });
    recover(next, "Replacement report");
    expect(button(root, "Review current report")?.disabled).toBe(true);
    await act(async () => { fail(new Error("Could not post the original report")); });
    await vi.waitFor(() => expect(button(root, "Review current report")?.disabled).toBe(false));
    expect(root.textContent).not.toContain("Could not post the original report");
    expect([...root.querySelectorAll("textarea")].map(node => node.value)).toEqual(["Replacement report", "My private edits"]);
    expect(workAct).toHaveBeenCalledExactlyOnceWith("post", "t1", "My private edits", { run: "run_1", hash: "x" });
    await act(() => { button(root, "Review current report")!.click(); });
    await act(() => { button(root, "Post report")!.click(); });
    expect(workAct).toHaveBeenLastCalledWith("post", "t1", "Replacement report", { run: "run_2", hash: "y" });
  });

  it("turns down only the reviewed report and keeps its refusal off a replacement", async () => {
    const initial = task();
    const { root, workAct, recover } = page(initial, "Same report text");
    let refuse!: (reason: Error) => void;
    const pending = new Promise<never>((_, reject) => { refuse = reject; });
    void pending.catch(() => {});
    workAct.mockReturnValueOnce(pending);
    await act(async () => { button(root, "Turn down")!.click(); });
    expect(workAct).toHaveBeenCalledExactlyOnceWith("decline", "t1", undefined, { run: "run_1", hash: "x" });
    recover(task({ work: { ...initial.work!, held: { run: "run_2", hash: "x" } } }), "Same report text");
    await act(async () => { refuse(new Error("The original decline could not be confirmed")); await pending.catch(() => {}); });
    await vi.waitFor(() => expect(button(root, "Turn down")?.disabled).toBe(false));
    expect(root.textContent).not.toContain("The original decline could not be confirmed");
    expect(root.querySelector("textarea")?.value).toBe("Same report text");
    expect(workAct).toHaveBeenCalledTimes(1);
  });

  it("shows a posting refusal when the reviewed report is still current", async () => {
    const { root, workAct } = page(task(), "Original report");
    workAct.mockRejectedValueOnce(new Error("Could not post this report"));
    await act(() => { button(root, "Post report")!.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Could not post this report"));
  });

  it.each(["post", "decline"] as const)(
    "shows the current report's unconfirmed %s even while its body is unavailable",
    async op => {
      const initial = task();
      const { root, workAct, recover } = page(initial, "Original report");
      let finish!: (error: Error) => void;
      const pending = new Promise<never>((_, reject) => { finish = reject; });
      void pending.catch(() => {});
      workAct.mockReturnValueOnce(pending);
      const edit = root.querySelector("textarea")!;
      await act(() => {
        edit.value = "Private author edits";
        edit.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const action = op === "post" ? "Post report" : "Turn down";
      await act(() => { button(root, action)!.click(); });
      recover(task());
      await act(async () => { finish(new Error("Portal did not confirm this report decision.")); await pending.catch(() => {}); });
      expect(root.textContent).toContain("Portal did not confirm this report decision.");
      expect(root.querySelector<HTMLInputElement>("textarea")?.value).toBe("Private author edits");
      expect(root.querySelector("textarea")?.readOnly).toBe(true);
      expect(button(root, "Post report")).toBeUndefined();
      expect(button(root, "Turn down")?.disabled).toBe(true);
      expect(workAct).toHaveBeenCalledExactlyOnceWith(op, "t1", op === "post" ? "Private author edits" : undefined, { run: "run_1", hash: "x" });

      recover(task({ work: { ...initial.work!, held: { run: "run_2", hash: "x" } } }), "Other report");
      expect(root.textContent).not.toContain("Portal did not confirm this report decision.");
      recover(task({ work: { ...initial.work!, state: "done" } }));
      expect(root.textContent).not.toContain("Portal did not confirm this report decision.");
      expect(workAct).toHaveBeenCalledTimes(1);
    },
  );

  it("offers no Post report for a report it cannot show (it is on another device, or no longer the one waiting)", () => {
    const { root } = page(task());
    expect(root.querySelector("textarea")).toBeNull();
    expect(button(root, "Post report")).toBeUndefined();
    expect(button(root, "Turn down")).toBeDefined();
  });
});

describe("Bot Studio's work rules", () => {
  function editor(conv: Record<string, unknown> = {}) {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const setBotWorkRules = vi.fn(async (_id: string, rules: { rows: Record<string, { start: string; results: string }> }, o: { confirm?: boolean }) => {
      if (rules.rows.federated?.start === "start" && rules.rows.federated.results === "post" && !o.confirm) {
        throw Object.assign(new Error("Mail from other organisations and portals would start this bot on its own and its answers would go back without you seeing them. Confirm to allow it."), { code: "confirm_required" });
      }
      return undefined;
    });
    const c = { setBotWorkRules } as unknown as Controller;
    const show = (next: Record<string, unknown>) =>
      act(() => render(<WorkRulesEditor c={c} conv={{ id: "b1", title: "Triage", bot: true, ...next } as never} />, root));
    show(conv);
    return { root, setBotWorkRules, show };
  }
  const select = (root: HTMLElement, id: string) => root.querySelector<HTMLSelectElement>(`#${id}`)!;
  const choose = async (el: HTMLSelectElement, v: string) => act(async () => { el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); });

  it("shows every row with today's defaults, and notices as never", () => {
    const { root } = editor();
    const rows = [...root.querySelectorAll("tr[data-row]")].map((r) => r.getAttribute("data-row"));
    expect(rows).toEqual(["own", "teammate", "colleague", "app", "org_mail", "federated", "schedule", "notice"]);
    expect([select(root, "rule-b1-own-start").value, select(root, "rule-b1-own-results").value]).toEqual(["start", "post"]);
    expect([select(root, "rule-b1-federated-start").value, select(root, "rule-b1-federated-results").value]).toEqual(["ask", "hold"]);
    expect(root.querySelector("tr[data-row=notice] select")).toBeNull();
  });

  it("saves a row as it is changed, and an app's own row", async () => {
    const { root, setBotWorkRules } = editor();
    await choose(select(root, "rule-b1-colleague-start"), "start");
    expect(setBotWorkRules).toHaveBeenLastCalledWith("b1", expect.objectContaining({ rows: expect.objectContaining({ colleague: { start: "start", results: "hold" } }) }), { confirm: false });
    const input = root.querySelector<HTMLInputElement>("input[placeholder='dev.mini.capital']")!;
    await act(async () => { input.value = "dev.mini.capital"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { button(root, "Add a row for this app")!.click(); });
    expect(setBotWorkRules).toHaveBeenLastCalledWith("b1", expect.objectContaining({ apps: [{ app: "dev.mini.capital", start: "ask", results: "hold" }] }), { confirm: false });
    await choose(select(root, "rule-b1-app-0-start"), "start");
    expect(setBotWorkRules).toHaveBeenLastCalledWith("b1", expect.objectContaining({ apps: [{ app: "dev.mini.capital", start: "start", results: "hold" }] }), { confirm: false });
  });

  it("accepts one reviewed Agent work rules confirmation before repaint", async () => {
    const { root, setBotWorkRules } = editor({ botWorkRules: { rows: { federated: { start: "start", results: "hold" } } } });
    await choose(select(root, "rule-b1-federated-results"), "post");
    let settle!: () => void;
    const held = new Promise<undefined>(resolve => { settle = () => resolve(undefined); });
    setBotWorkRules.mockReturnValueOnce(held);
    try {
      const approve = button(root, "Allow anyway")!, cancel = button(root, "Keep it waiting")!;
      await act(() => { approve.click(); approve.click(); cancel.click(); });
      expect(setBotWorkRules).toHaveBeenCalledTimes(2);
      expect(button(root, "Allow anyway")?.disabled).toBe(true);
      expect(button(root, "Keep it waiting")?.disabled).toBe(true);
      await act(async () => { settle(); await held; });
      expect(root.querySelector("[role=alert]")).toBeNull();
      expect(setBotWorkRules.mock.calls[1]?.[2]).toEqual({ confirm: true });
    } finally { settle(); }
  });

  it("does not offer an earlier bot's work rule confirmation on a replacement bot", async () => {
    const { root, setBotWorkRules, show } = editor({ botWorkRules: { rows: { federated: { start: "start", results: "hold" } } } });
    let reject!: (error: Error) => void;
    const held = new Promise<undefined>((_, fail) => { reject = fail; });
    setBotWorkRules.mockReturnValueOnce(held);
    try {
      await choose(select(root, "rule-b1-federated-results"), "post");
      show({ id: "b2", title: "Second bot" });
      await act(async () => {
        reject(Object.assign(new Error("Original bot confirmation"), { code: "confirm_required" }));
        await held.catch(() => {});
      });
      expect(button(root, "Allow anyway")).toBeUndefined();
      expect(root.textContent).not.toContain("Original bot confirmation");
      expect(setBotWorkRules).toHaveBeenCalledTimes(1);
      expect(select(root, "rule-b2-federated-results").value).toBe("hold");
    } finally { reject(new Error("Test completed")); }
  });

  it("asks before remote mail may run with its answers going out, says why, and saves only on Allow anyway", async () => {
    const { root, setBotWorkRules } = editor({ botWorkRules: { rows: { federated: { start: "start", results: "hold" } } } });
    await choose(select(root, "rule-b1-federated-results"), "post");
    const alert = root.querySelector("[role=alert]");
    expect(alert?.textContent).toContain("answers would go back without you seeing them");
    expect(setBotWorkRules).toHaveBeenCalledTimes(1);
    // nothing else changes while it asks; keeping it waiting puts the row back
    expect(select(root, "rule-b1-own-start").disabled).toBe(true);
    await act(async () => { button(root, "Keep it waiting")!.click(); });
    expect(select(root, "rule-b1-federated-results").value).toBe("hold");
    await choose(select(root, "rule-b1-federated-results"), "post");
    await act(async () => { button(root, "Allow anyway")!.click(); });
    expect(setBotWorkRules).toHaveBeenLastCalledWith("b1", expect.objectContaining({ rows: expect.objectContaining({ federated: { start: "start", results: "post" } }) }), { confirm: true });
    expect(root.querySelector("[role=alert]")).toBeNull();
  });
});

it.each(["review button", "outside button"] as const)("keeps edited held report text private after a replacement (focus on %s)", async (focus) => {
  const original = task();
  const { root, workAct, recover } = page(original, "Same report text");
  await act(async () => {
    const box = root.querySelector("textarea")!;
    box.value = "My unpublished change";
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const replacement = task({ work: { ...original.work!, held: { run: "run_2", hash: "x" } } });
  recover(replacement, "Same report text");
  expect(root.querySelector("textarea")?.value).toBe("Same report text");
  expect(root.querySelector<HTMLTextAreaElement>('textarea[id$="-private"]')?.value).toBe("My unpublished change");
  expect(button(root, "Post report")?.disabled).toBe(true);
  expect(workAct).not.toHaveBeenCalled();
  const review = must(button(root, "Review current report"));
  const current = must(root.querySelector<HTMLTextAreaElement>("#work-report-t1"));
  const outside = document.body.appendChild(document.createElement("button"));
  try {
    (focus === "review button" ? review : outside).focus();
    await act(() => { review.click(); });
    expect(review.isConnected).toBe(false);
    expect(current.readOnly).toBe(false);
    expect(document.activeElement).toBe(focus === "review button" ? current : outside);
  } finally { outside.remove(); }
  expect(workAct).not.toHaveBeenCalled();
  expect(root.querySelector<HTMLTextAreaElement>('textarea[id$="-private"]')?.value).toBe("My unpublished change");
  await act(async () => { button(root, "Post report")!.click(); });
  expect(workAct.mock.calls).toEqual([["post", "t1", "Same report text", { run: "run_2", hash: "x" }]]);
});

it("keeps an intentionally emptied private Work report separate from a replacement", async () => {
  const original = task();
  const { root, workAct, recover } = page(original, "Original report");
  const box = () => must(root.querySelector<HTMLTextAreaElement>("#work-report-t1"));
  await act(() => {
    box().value = "";
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(button(root, "Post report")?.disabled).toBe(true);
  const replacement = task({ work: { ...original.work!, held: { run: "run_2", hash: "x" } } });
  recover(replacement, "Different revised report");
  expect(box().value).toBe("Different revised report");
  expect(box().readOnly).toBe(true);
  const old = must(root.querySelector<HTMLTextAreaElement>('textarea[id$="-private"]'));
  expect(old.value).toBe("");
  expect(old.readOnly).toBe(true);
  expect(root.textContent).toContain("You left this draft blank.");
  expect(button(root, "Post report")?.disabled).toBe(true);
  expect(button(root, "Turn down")?.disabled).toBe(true);
  await act(() => must(button(root, "Review current report")).click());
  expect(box().readOnly).toBe(false);
  expect(box().value).toBe("Different revised report");
  expect(old.isConnected).toBe(true);
  expect(button(root, "Post report")?.disabled).toBe(false);
  expect(workAct).not.toHaveBeenCalled();
});

it("keeps both private Work report edits across consecutive review replacements", async () => {
  const original = task();
  const { root, workAct, recover } = page(original, "Report A");
  const current = () => must(root.querySelector<HTMLTextAreaElement>("#work-report-t1"), "current report");
  const earlier = () => [...root.querySelectorAll<HTMLTextAreaElement>("textarea")].filter(box => box !== current());
  const edit = (next: string) => {
    const box = current();
    box.value = next;
    box.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const replacement = (run: string, hash = "x") => task({ work: { ...original.work!, held: { run, hash } } });
  await act(() => edit("My private first edit"));
  recover(replacement("run_2"), "Report B");
  expect(earlier().map(box => box.value)).toEqual(["My private first edit"]);
  await act(() => must(button(root, "Review current report"), "review B").click());

  await act(() => edit("My private second edit"));
  recover(replacement("run_2", "y"), "Report C");
  expect(current().value).toBe("Report C");
  expect(current().readOnly).toBe(true);
  expect(button(root, "Post report")?.disabled).toBe(true);
  expect(earlier().map(box => box.value)).toEqual(["My private first edit", "My private second edit"]);
  expect(earlier().every(box => box.readOnly)).toBe(true);
  expect(workAct).not.toHaveBeenCalled();

  await act(() => must(button(root, "Review current report"), "review C").click());
  expect(current().readOnly).toBe(false);
  expect(earlier().map(box => box.value)).toEqual(["My private first edit", "My private second edit"]);
  expect(workAct).not.toHaveBeenCalled();
  await act(async () => { must(button(root, "Post report"), "post C").click(); });
  expect(workAct.mock.calls).toEqual([["post", "t1", "Report C", { run: "run_2", hash: "y" }]]);
});

it("keeps the current private Work edit readable while the same report cannot be read", async () => {
  const original = task();
  const { root, workAct, recover } = page(original, "Saved report");
  const box = () => must(root.querySelector<HTMLTextAreaElement>("#work-report-t1"));
  await act(() => {
    box().value = "My unsent correction";
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });

  recover(original);
  const draft = must(root.querySelector<HTMLTextAreaElement>("#work-report-t1-private-unavailable"), "private recovery draft");
  expect(draft.value).toBe("My unsent correction");
  expect(draft.readOnly).toBe(true);
  expect(button(root, "Post report")).toBeUndefined();
  expect(button(root, "Turn down")?.disabled).toBe(true);
  expect(workAct).not.toHaveBeenCalled();

  recover(original, "Saved report");
  expect(root.querySelector("#work-report-t1-private-unavailable")).toBeNull();
  expect(box().readOnly).toBe(false);
  expect(box().value).toBe("My unsent correction");
  expect(workAct).not.toHaveBeenCalled();
});

it.each(["review", "complete editing"] as const)("recovers an interrupted report composition without accidentally posting it (%s)", async outcome => {
  const report = task();
  const { root, workAct, recover } = page(report, "Saved report");
  const box = () => must(root.querySelector<HTMLTextAreaElement>("#work-report-t1"));
  const retired = box();
  const draft = "My unsent correction 確認";
  await act(() => {
    retired.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    retired.value = draft;
    retired.dispatchEvent(new Event("input", { bubbles: true }));
  });
  recover(report);
  expect(root.querySelector<HTMLTextAreaElement>("#work-report-t1-private-unavailable")?.value).toBe(draft);
  expect(button(root, "Post report")).toBeUndefined();
  recover(report, "Saved report");
  expect(box()).not.toBe(retired);
  expect(box().value).toBe(draft);
  const post = must(button(root, "Post report"));
  expect(post.disabled).toBe(true);
  expect(root.textContent).toContain("Typing was interrupted. Review the draft before posting.");
  await act(() => { retired.dispatchEvent(new Event("compositionend", { bubbles: true })); post.click(); });
  expect(workAct).not.toHaveBeenCalled();
  expect(post.disabled).toBe(true);

  const visible = outcome === "review" ? draft : "My unsent correction 確認済み";
  if (outcome === "review") {
    await act(() => { must(button(root, "Keep this draft")).click(); });
  } else {
    await act(() => {
      box().dispatchEvent(new Event("compositionstart", { bubbles: true }));
      box().value = visible;
      box().dispatchEvent(new Event("compositionend", { bubbles: true }));
    });
  }
  expect(box().value).toBe(visible);
  expect(workAct).not.toHaveBeenCalled();
  expect(post.disabled).toBe(false);
  await act(() => { post.click(); });
  expect(workAct).toHaveBeenCalledExactlyOnceWith("post", "t1", visible, { run: "run_1", hash: "x" });
});

it("sends one reviewed report when Post is clicked twice before repaint", async () => {
  const { root, workAct } = page(task(), "Reviewed report");
  const post = button(root, "Post report")!;
  await act(async () => { post.click(); post.click(); });
  expect(workAct.mock.calls).toEqual([["post", "t1", "Reviewed report", { run: "run_1", hash: "x" }]]);
});

describe("AGT-50 · Bot Studio's limits on board tasks", () => {
  function editor(conv: Record<string, unknown> = {}) {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const setBotWorkRules = vi.fn(async () => undefined);
    const c = { setBotWorkRules } as unknown as Controller;
    act(() => render(<WorkRulesEditor c={c} conv={{ id: "b1", title: "Finance helper", bot: true, ...conv } as never} />, root));
    return { root, setBotWorkRules };
  }
  const typeTag = async (root: HTMLElement, v: string) => {
    const input = must(root.querySelector<HTMLInputElement>("#board-tag-b1"));
    await act(async () => { input.value = v; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { input.dispatchEvent(new Event("blur")); });
  };

  it("saves a tag and an at-once limit with the rows, and keeps them when a row changes", async () => {
    const { root, setBotWorkRules } = editor();
    await typeTag(root, "#Invoice");
    expect(setBotWorkRules).toHaveBeenLastCalledWith("b1", expect.objectContaining({ tag: "invoice" }), { confirm: false });
    const max = must(root.querySelector<HTMLSelectElement>("#board-max-b1"));
    await act(async () => { max.value = "3"; max.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(setBotWorkRules).toHaveBeenLastCalledWith("b1", expect.objectContaining({ tag: "invoice", maxAtOnce: 3 }), { confirm: false });
    const row = must(root.querySelector<HTMLSelectElement>("#rule-b1-colleague-start"));
    await act(async () => { row.value = "start"; row.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(setBotWorkRules).toHaveBeenLastCalledWith("b1", expect.objectContaining({ tag: "invoice", maxAtOnce: 3, rows: expect.objectContaining({ colleague: { start: "start", results: "hold" } }) }), { confirm: false });
    expect(root.textContent).toContain("Only a task with #invoice in its title or notes starts on its own");
  });

  it.each(["Enter", "blur", "native Enter", "legacy Enter", "repeated Enter"] as const)("does not save an unfinished board tag on %s", async (commit) => {
    const { root, setBotWorkRules } = editor({ botWorkRules: { tag: "release", maxAtOnce: 2 } });
    const input = must(root.querySelector<HTMLInputElement>("#board-tag-b1"));
    const tracked = commit === "Enter" || commit === "blur";
    await act(() => {
      if (tracked) input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.value = "#rev";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const key = commit === "blur" ? new Event("blur") : new KeyboardEvent("keydown", {
      key: "Enter", bubbles: true, cancelable: true, isComposing: commit === "native Enter", repeat: commit === "repeated Enter",
    });
    if (commit === "legacy Enter") Object.defineProperty(key, "keyCode", { value: 229 });
    await act(() => { input.dispatchEvent(key); });
    expect(setBotWorkRules).not.toHaveBeenCalled();
    expect(key.defaultPrevented).toBe(false);
    expect(root.textContent).toContain("Only a task with #release");
    await act(() => {
      input.value = "#Review-確認";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      expect(setBotWorkRules).not.toHaveBeenCalled();
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(setBotWorkRules).toHaveBeenCalledExactlyOnceWith("b1", expect.objectContaining({ tag: "review-確認", maxAtOnce: 2 }), { confirm: false });
  });

  it("refuses a tag that is not one word, saves nothing, and clears the tag when emptied", async () => {
    const { root, setBotWorkRules } = editor({ botWorkRules: { tag: "invoice", maxAtOnce: 2 } });
    expect(must(root.querySelector<HTMLInputElement>("#board-tag-b1")).value).toBe("#invoice");
    expect(must(root.querySelector<HTMLSelectElement>("#board-max-b1")).value).toBe("2");
    await typeTag(root, "two words");
    expect(setBotWorkRules).not.toHaveBeenCalled();
    expect(root.querySelector("[role=alert]")?.textContent).toContain("one word");
    await typeTag(root, "");
    const saved = (setBotWorkRules.mock.calls.at(-1) as unknown[] | undefined)?.[1] as Record<string, unknown>;
    expect(saved).not.toHaveProperty("tag");
    expect(saved.maxAtOnce).toBe(2);
  });

  it("says on the Work page why an untagged task waits for the owner's Start", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const t = task({ title: "Reconcile Lumen Hosting", work: { state: "waiting_owner", wait: "start", host: null, claimedAt: 1, error: null } });
    const tagged = task({ id: "t2", title: "Check Brightside Cabs #invoice", work: { state: "waiting_owner", wait: "start", host: null, claimedAt: 1, error: null } });
    const c = { loadWork: async () => {}, workAct: vi.fn(), scheduledRuns: async () => ({ runs: [], incomplete: false }), state: { convs: [{ id: "b1", title: "Finance helper", bot: true }] } } as unknown as Controller;
    const s = { convs: [{ id: "b1", title: "Finance helper", bot: true }], sessions: {}, runs: {}, work: { loading: false, team: true, bots: [{ id: "b1", title: "Finance helper", address: BOT, tag: "invoice", registered: true, tasks: [t, tagged] }] } } as unknown as UiState;
    act(() => render(<WorkView c={c} s={s} />, root));
    const items = [...root.querySelectorAll(".ag-mail-list li")].map((li) => li.textContent ?? "");
    expect(items[0]).toContain("Not tagged #invoice, so it waits for your Start.");
    expect(items[1]).not.toContain("Not tagged");
    expect(button(root, "Start")).toBeTruthy();
  });
});

it("recovers when the Agent Work controller cannot open without moving an assignment", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const loadWork = vi.fn(async () => {}).mockRejectedValueOnce(new Error("Synthetic Work startup failure"));
  const workAct = vi.fn();
  const c = { loadWork, workAct, scheduledRuns: vi.fn(async () => ({ runs: [], incomplete: false })) } as unknown as Controller;
  const s = { convs: [{ id: "b1", title: "Triage", bot: true }], sessions: {}, runs: {} } as UiState;
  try {
    await act(() => render(<WorkView c={c} s={s} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Could not open Agent Work"));
    expect(root.querySelector('[aria-label="Scheduled runs waiting for you"]')).not.toBeNull();
    const retry = must(button(root, "Retry Agent Work"), "Work Retry");
    await act(() => { retry.click(); retry.click(); });
    expect(loadWork).toHaveBeenCalledTimes(2);
    await act(() => render(<WorkView c={c} s={{ ...s, work: { loading: false, team: true, bots: [] } }} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("No bots yet"));
    expect(workAct).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps unfinished Agent Work reports private until an explicit post", async () => {
  const { root, workAct } = page(task(), "Original reviewed report");
  const report = must(root.querySelector<HTMLTextAreaElement>("#work-report-t1"), "report");
  const post = must(button(root, "Post report"), "post");
  await act(() => {
    report.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    report.value = "ka";
    report.dispatchEvent(new Event("input", { bubbles: true }));
    post.click();
  });
  expect(workAct).not.toHaveBeenCalled();
  await act(() => {
    report.value = "確認しました";
    report.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    expect(workAct).not.toHaveBeenCalled();
    post.click(); post.click();
  });
  expect(workAct).toHaveBeenCalledExactlyOnceWith("post", "t1", "確認しました", { run: "run_1", hash: "x" });
});

it("distinguishes last-confirmed waiting and empty bot queues from fresh team work", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const convs = [{ id: "b1", title: "Triage", bot: true }, { id: "b2", title: "Planner", bot: true }];
  const triage = { id: "b1", title: "Triage", registered: true, tasks: [task()], held: { t1: "An earlier report" } };
  const planner = { id: "b2", title: "Planner", registered: true, tasks: [] as WorkTask[] };
  const make = (work: UiState["work"]) => ({ convs, runs: {}, sessions: {}, work } as unknown as UiState);
  let s = make({ loading: false, team: true, bots: [triage, planner] });
  const loadWork = vi.fn(async () => {});
  const workAct = vi.fn();
  const c = { loadWork, workAct, scheduledRuns: async () => ({ runs: [], incomplete: false }) } as unknown as Controller;
  const show = () => render(<WorkView c={c} s={s} />, root);
  const triageRow = () => must(root.querySelector('[aria-label="Triage: work"]'));
  const plannerRow = () => must(root.querySelector('[aria-label="Planner: work"]'));
  const pending = () => [...root.querySelectorAll('[role="status"]')].some(node => node.textContent === "Checking team work…");
  let fail = () => {}, settle = () => {};
  const interrupted = new Promise<void>(resolve => { fail = resolve; });
  const subsequent = new Promise<void>(resolve => { settle = resolve; });
  try {
    await act(show);
    expect(triageRow().textContent).toContain("1 waiting for you");
    expect(plannerRow().textContent).toContain("No open tasks.");
    expect(root.textContent).not.toContain("Last confirmed:");
    loadWork.mockClear();
    const base = must(s.work);
    const error = "Synthetic team queue failed";
    loadWork.mockImplementationOnce(async () => {
      s = make({ ...base, loading: true });
      show();
      await interrupted;
      s = make({ ...base, error });
      show();
    });
    await act(() => must(button(root, "Check now")).click());
    const assertCached = () => {
      expect(triageRow().textContent).toContain("Last confirmed: 1 waiting for you");
      expect(plannerRow().textContent).toContain("Last confirmed: no open tasks.");
      expect(triageRow().textContent).toContain("Check the release notes");
      expect(triageRow().textContent).toContain("Takes work");
      expect(button(root, "Post report")?.disabled).toBe(true);
    };
    assertCached();
    expect(pending()).toBe(true);
    await act(async () => { fail(); await interrupted; });
    assertCached();
    expect(pending()).toBe(false);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(error);

    loadWork.mockImplementationOnce(async () => {
      s = make({ ...base, loading: true, error });
      show();
      await subsequent;
      const next = task({ id: "t2", title: "Read the new plan", assignee: "bot:usr_me/b2" as BotAddress });
      s = make({ ...base, bots: [{ ...triage, tasks: [] }, { ...planner, tasks: [next] }] });
      show();
    });
    await act(() => must(button(root, "Check now")).click());
    assertCached();
    expect(pending()).toBe(true);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    await act(async () => { settle(); await subsequent; });
    expect(triageRow().textContent).toContain("No open tasks.");
    expect(plannerRow().textContent).toContain("1 waiting for you");
    expect(root.textContent).not.toContain("Last confirmed:");
    expect(pending()).toBe(false);
    expect(loadWork).toHaveBeenCalledTimes(2);
    expect(workAct).not.toHaveBeenCalled();
  } finally {
    fail();
    settle();
    await act(() => render(null, root));
    root.remove();
  }
});

it("retires an Agent Work report as soon as Check now is pressed", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const loadWork = vi.fn(async () => {});
  const workAct = vi.fn(async () => ({ outcome: "done" }));
  const c = { loadWork, workAct, scheduledRuns: async () => ({ runs: [], incomplete: false }) } as unknown as Controller;
  const t = task();
  const s = { convs: [{ id: "b1", title: "Triage", bot: true }], runs: {}, sessions: {},
    work: { loading: false, team: true, bots: [{ id: "b1", title: "Triage", registered: true, address: BOT, tasks: [t], held: { t1: "First review" } }] },
  } as unknown as UiState;
  try {
    await act(() => render(<WorkView c={c} s={s} />, root));
    const old = must(button(root, "Post report"), "old report");
    const check = must(button(root, "Check now"), "check");
    await act(() => { check.click(); old.click(); });
    expect(workAct).not.toHaveBeenCalled();
    const work = must(s.work, "work queue");
    await act(() => render(<WorkView c={c} s={{ ...s, work: { ...work, error: "Synthetic queue read failed" } }} />, root));
    expect(button(root, "Post report")?.disabled).toBe(true);
    expect(root.textContent).toContain("Last confirmed work");
    await act(() => render(<WorkView c={c} s={{ ...s, work: { ...work } }} />, root));
    await act(() => must(button(root, "Post report"), "fresh report").click());
    expect(workAct).toHaveBeenCalledExactlyOnceWith("post", "t1", "First review", { run: "run_1", hash: "x" });
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
