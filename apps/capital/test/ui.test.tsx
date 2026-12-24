// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  setTitle: vi.fn(), send: vi.fn(),
  handlers: {} as Record<string, (arg?: unknown) => void>,
  hourCalls: [] as Array<string | undefined>,
  fail: null as Error | null,
  ctx: { workspace: "local:one" },
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: mocks.ctx,
    view: { params: {} },
    on: (name: string, cb: (arg?: unknown) => void) => { mocks.handlers[name] = cb; return () => { delete mocks.handlers[name]; }; },
    ui: { setTitle: mocks.setTitle },
    intents: { send: mocks.send },
    call: async (name: string) => {
      if (mocks.fail) throw mocks.fail;
      if (name.includes("hour.list")) mocks.hourCalls.push(mocks.ctx.workspace);
      return name.includes("analytics.weekly")
        ? { count: 0, outputCount: 0, interruptions: 0, recommendation: "", categoryCounts: {}, modes: { human: 0, agent: 0, oversight: 0 }, timeBands: { morning: 0, afternoon: 0, evening: 0 } }
        : { hours: [], backlog: [], tasks: [] };
    },
  },
}));
import { App } from "../src/App";
import { TodayView } from "../src/TodayView";
import { BackupView } from "../src/BackupView";

const host = document.createElement("div"); document.body.append(host);
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const hostInShell = (on: boolean) => Object.defineProperty(window, "parent", { configurable: true, get: () => (on ? ({} as Window) : window) });
async function mount() { await act(async () => { render(<App />, host); }); await act(async () => { await Promise.resolve(); }); }
const tab = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("nav button")].find(b => b.textContent === label)!;

afterEach(() => { render(null, host); mocks.fail = null; mocks.ctx.workspace = "local:one"; mocks.hourCalls.length = 0; vi.clearAllMocks(); if (realParent) Object.defineProperty(window, "parent", realParent); else hostInShell(false); });

describe("Capital chrome", () => {
  it("standalone keeps its masthead and names the view for the shell", async () => {
    hostInShell(false);
    await mount();
    expect(host.querySelector("h1")?.textContent).toBe("Capital");
    expect(host.querySelector(".masthead")).not.toBeNull();
    expect(mocks.setTitle).toHaveBeenLastCalledWith("Today", "Capital");
  });

  it("scrolls the open section into the middle of a bar that is too narrow for all of them", async () => {
    hostInShell(true);
    // Every tab is 100 wide in a bar 250 wide.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const nav = this.closest("nav"), at = nav && this !== nav ? [...nav.children].indexOf(this) * 100 - nav.scrollLeft : 0;
      return new DOMRect(at, 0, this === nav ? 250 : 100, 20);
    });
    await mount();
    if (tab("More")) await act(async () => { tab("More").click(); });
    await act(async () => { tab("Agent queue").click(); });
    expect(host.querySelector("nav")?.scrollLeft).toBe(225);
    vi.restoreAllMocks();
  });

  it("in the shell drops the duplicate masthead, keeps the section bar, and retitles on navigation", async () => {
    hostInShell(true);
    await mount();
    expect(host.querySelector(".masthead")).toBeNull();
    expect(host.textContent).not.toContain("Make the next hour count.");
    const h1 = host.querySelector("h1")!;
    expect(h1.classList.contains("sr-only")).toBe(true);
    expect(h1.textContent).toBe("Today");
    await act(async () => { tab("Backlog").click(); });
    expect(mocks.setTitle).toHaveBeenLastCalledWith("Backlog", "Capital");
    expect(host.querySelector("h1")?.textContent).toBe("Backlog");
    expect(tab("Backlog").getAttribute("aria-current")).toBe("page");
  });
});

it("sends one exact Capital-to-Focus start and does not mistake an approval for a missing app", async () => {
  const d = new Date();
  const date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
  let finish!: (reply: unknown) => void;
  mocks.send.mockResolvedValue({ ok: false, status: "cancelled" }).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const noop = () => {};
  try {
    await act(() => render(<TodayView closeHourId={null} hours={[{ id: "hour-fixture", date, startTime: "09:00", intention: "Draft", category: "Writing" }]}
      act={async () => true} actAll={async () => 1} intention="" setIntention={noop} expectedOutput="" setExpected={noop} category="Work" setCategory={noop}
      energy="Medium" setEnergy={noop} />, host));
    const start = [...host.querySelectorAll("button")].find(b => b.textContent === "Start Focus timer");
    if (!start) throw new Error("Expected the Focus start control");
    await act(() => { start.click(); start.click(); });
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledWith({ intent: "focus.start", data: {
      title: "Draft", minutes: 60, linkedHourId: "hour-fixture", category: "Writing", expectedWorkspace: "local:one", back: { view: "main", params: { closeHourId: "hour-fixture" } },
    } });
    expect(start.disabled).toBe(true);
    await act(async () => { finish({ ok: false, status: "pending", handler: "dev.mini.focus" }); });
    expect(host.textContent).toContain("Focus is waiting for approval in Requests.");
    expect(host.textContent).not.toContain("Install Focus");
    mocks.send.mockResolvedValueOnce({ ok: true, status: "ok", output: { session: { status: "active", linkedHourId: "hour-fixture" } } });
    await act(async () => { start.click(); });
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain("Focus timer started.");
  } finally {
    await act(async () => { finish?.({ ok: false, status: "cancelled" }); });
  }
});

it("imports only the latest Capital backup and ignores a read after leaving History", async () => {
  const apply = vi.fn(async () => true);
  await act(() => render(<BackupView hours={[]} call={async () => { throw new Error("Unexpected read"); }} act={apply} setError={vi.fn()} />, host));
  const choose = (name: string) => {
    const input = host.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error("Expected backup picker");
    const file = new File([], name, { type: "application/json" });
    let finish!: (text: string) => void;
    Object.defineProperty(file, "text", { value: () => new Promise<string>(resolve => { finish = resolve; }) });
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return (backup: object) => finish(JSON.stringify(backup));
  };
  const first = choose("older.json");
  const second = choose("current.json");
  const current = { version: 1, hours: [{ id: "current" }], backlog: [], tasks: [] };
  await act(async () => { second(current); });
  await act(async () => { first({ ...current, hours: [{ id: "old" }] }); });
  expect(apply.mock.calls).toEqual([["backup.import", { backup: current }, "Backup imported. What was here already stayed as it was."]]);
  const pending = choose("left-behind.json");
  await act(() => render(null, host));
  await act(async () => { pending({ ...current, hours: [{ id: "left-behind" }] }); });
  expect(apply).toHaveBeenCalledTimes(1);
});

it("downloads one Capital JSON export and ignores an unfinished export after leaving History", async () => {
  const backup = { version: 1, hours: [{ id: "fixture" }], backlog: [], tasks: [] };
  const call = vi.fn();
  const setError = vi.fn();
  const view = () => <BackupView hours={[]} call={call} act={async () => true} setError={setError} />;
  const exportButton = () => {
    const button = [...host.querySelectorAll("button")].find(item => item.textContent === "Save a backup");
    if (!button) throw new Error("Expected the JSON export button");
    return button;
  };
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:capital-fixture");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const names: string[] = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
  try {
    let finish!: (value: typeof backup) => void;
    call.mockImplementation(() => new Promise<typeof backup>(resolve => { finish = resolve; }));
    await act(() => render(view(), host));
    await act(() => { exportButton().click(); exportButton().click(); });
    expect(call.mock.calls).toEqual([["backup.export"]]);
    await act(async () => { finish(backup); });
    expect(click).toHaveBeenCalledTimes(1);
    expect(names).toEqual(["capital-backup.json"]);
    expect(revoke).toHaveBeenCalledWith("blob:capital-fixture");
    await act(() => exportButton().click());
    expect(call).toHaveBeenCalledTimes(2);
    await act(() => render(null, host));
    await act(async () => { finish(backup); });
    expect(create).toHaveBeenCalledTimes(1);
    expect(setError).not.toHaveBeenCalled();
  } finally {
    create.mockRestore(); revoke.mockRestore(); click.mockRestore();
  }
});

it("keeps a Capital backup import exclusive until the pending write settles", async () => {
  let settle!: (value: boolean) => void;
  const apply = vi.fn(async (_action: string, _body: object) => true);
  apply.mockImplementationOnce(() => new Promise<boolean>(resolve => { settle = resolve; }));
  await act(() => render(<BackupView hours={[]} call={async () => { throw new Error("Unexpected read"); }} act={apply} setError={vi.fn()} />, host));
  const input = host.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("Expected backup picker");
  let attempt = 0;
  const choose = async (id: string) => {
    const file = new File([], `${id}.json`, { type: "application/json" });
    Object.defineProperty(file, "text", { value: async () => { attempt++; return JSON.stringify({ version: 1, hours: [{ id }], backlog: [], tasks: [] }); } });
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  };
  await choose("first-fixture");
  await choose("blocked-fixture");
  expect(apply).toHaveBeenCalledTimes(1);
  expect(attempt).toBe(1);
  expect(input.disabled).toBe(true);
  await act(async () => { settle(false); });
  expect(input.disabled).toBe(false);
  await choose("retry-fixture");
  expect(apply).toHaveBeenCalledTimes(2);
  expect(apply).toHaveBeenLastCalledWith("backup.import", { backup: { version: 1, hours: [{ id: "retry-fixture" }], backlog: [], tasks: [] } }, "Backup imported. What was here already stayed as it was.");
});

describe("Capital after the workspace or the pane changes", () => {
  it("reads the new workspace after a switch instead of asking to reopen", async () => {
    await mount();
    expect(mocks.hourCalls).toEqual(["local:one"]);
    mocks.ctx.workspace = "local:two";
    await act(async () => { mocks.handlers.context(); });
    await act(async () => { await Promise.resolve(); });
    expect(mocks.hourCalls).toEqual(["local:one", "local:two"]);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("reads again when the pane is shown or events were missed", async () => {
    await mount();
    await act(async () => { mocks.handlers.visibility(false); });
    expect(mocks.hourCalls).toHaveLength(1);
    await act(async () => { mocks.handlers.visibility(true); });
    expect(mocks.hourCalls).toHaveLength(2);
    await act(async () => { mocks.handlers["events.lagged"](); });
    expect(mocks.hourCalls).toHaveLength(3);
  });

  it("shows the plain message of a failed call, without an Error prefix", async () => {
    mocks.fail = new Error("Capital could not read your hours.");
    await mount();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Capital could not read your hours.");
  });
});
