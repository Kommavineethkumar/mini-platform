// @vitest-environment happy-dom
// Time left, and a time to run it later, through the whole app: the real App, `LiveSession`, xterm and `PtyLink`, with a fake
// WebSocket and a Schedule that answers like the real one. What is learned and what never is, the status pill, planning a command,
// its event pressed in Schedule, the list, and the lab off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const f = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  on: new Map<string, Set<(payload?: unknown) => void>>(),
  toast: vi.fn<(m: string, a?: string, b?: string) => void>(),
  openView: vi.fn<(v: unknown) => void>(),
  params: undefined as unknown,
  slot: "pane",
  stored: {} as Record<string, unknown>,
  gets: [] as string[],
  sessions: [] as Record<string, unknown>[],
  spawned: [] as { cwd?: string }[],
  // ---- Schedule
  here: true,
  asked: [] as { action: string; input: Record<string, unknown> }[],
  events: [] as { task: string; start: string; id: string }[],
  answer: {} as Record<string, unknown>,
}));

vi.mock("@mini/sdk", async () => { const { overInvoke } = await import("./waits"), mini = {
    theme: "light", get settings() { return f.settings; }, view: { get slot() { return f.slot; }, get params() { return f.params; } }, visible: true,
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { const all = f.on.get(event) ?? new Set(); all.add(cb); f.on.set(event, all); return () => { all.delete(cb); }; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: {
      snapshot: vi.fn(), rename: vi.fn(), kill: async () => {}, list: async () => f.sessions.map((s) => ({ ...s })),
      spawn: async (o: { cwd?: string }) => {
        f.spawned.push(o.cwd ? { cwd: o.cwd } : {});
        const s = { id: `new${f.spawned.length}`, status: "running", cwd: o.cwd ?? "/default" };
        f.sessions.push(s);
        return s;
      },
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }),
    },
    kv: {
      get: async (k: string) => { f.gets.push(k); return f.stored[k] === undefined ? undefined : JSON.parse(JSON.stringify(f.stored[k])); },
      set: async (k: string, v: unknown) => { f.stored[k] = JSON.parse(JSON.stringify(v)); },
      delete: async () => {},
    },
    cap: async (id: string, op: string) => { f.gets.push(`${id}/${op}`); return { actions: f.here ? ["schedule.time.open.v1", "schedule.event.create.v1", "schedule.event.undo.v1", "schedule.about.list.v1"].map((x) => ({ id: x })) : [] }; },
    invoke: async (action: string, input: Record<string, unknown>) => {
      f.asked.push({ action, input });
      if (action in f.answer) return f.answer[action];
      const ok = (output: unknown) => ({ status: "ok", output });
      if (action === "schedule.time.open.v1") return ok({ times: ["2026-12-03T16:30", "2026-12-04T09:00", "2026-12-04T13:00"].map((start) => ({ start, end: start })) });
      if (action === "schedule.about.list.v1") return ok({ events: f.events });
      if (action === "schedule.event.create.v1") {
        const about = input.about as { task: string };
        f.events.push({ task: about.task, start: `${input.date}T${input.time}`, id: "e1" });
        return ok({ created: true, id: "e1", version: 7 });
      }
      f.events = f.events.filter((e) => e.id !== input.id);
      return ok({ removed: true });
    },
    intents: { send: async () => ({ ok: true }) },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: f.toast, toastError: f.toast, openView: f.openView },
    updateSettings: vi.fn(async () => {}),
  };
  return { mini: Object.assign(mini, { invokeOrWait: overInvoke(mini.invoke as never) }) };
});
import { answer } from "./waits";

class FakeWs {
  static all: FakeWs[] = [];
  binaryType = ""; readyState = 0;
  onopen: (() => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null; onmessage: ((e: { data: unknown }) => void) | null = null;
  sent: unknown[] = [];
  constructor(readonly url: string) { FakeWs.all.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); this.onmessage?.({ data: '{"type":"hello","resume":{"start":0,"delta":false}}' }); }); }
  send(d: unknown) { this.sent.push(d); }
  close() { this.readyState = 3; }
  typed() { return this.sent.filter((x): x is Uint8Array => x instanceof Uint8Array).map((x) => new TextDecoder().decode(x)).join(""); }
}
vi.stubGlobal("WebSocket", FakeWs);

const { App } = await import("../src/App");
const { keyOf } = await import("../src/runtime/usual");
const root = document.createElement("div");
const ESC = "\u001b", BEL = "\u0007";
const osc = (s: string) => `${ESC}]${s}${BEL}`;
const prompt = (cwd = "/w") => `${osc(`7;file://h${cwd}`)}${osc("133;A")}$ `;
const start = (cmd: string) => `${cmd}\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${osc("133;C")}`;

const NOW = new Date(2026, 11, 3, 14, 5).getTime(), S = 1000, USUAL = "runtime/usual/v1", PLANS = "runtime/plans/v1";
const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const later = (ms: number) => { vi.setSystemTime(Date.now() + ms); };
const socket = (id: string) => { const s = FakeWs.all.filter((w) => w.url.endsWith(`/${id}`)).at(-1); if (!s) throw new Error(`no socket for ${id}`); return s; };
const feed = async (s: string, id = "one") => { const ws = socket(id); act(() => ws.onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(60); };
const by = <T extends HTMLElement = HTMLElement>(sel: string, words: string) => [...document.querySelectorAll<T>(sel)].find((e) => e.getAttribute("aria-label") === words || e.textContent?.includes(words));
const press = async (e: HTMLElement | null | undefined) => { if (!e) throw new Error("nothing to press"); await act(async () => { e.click(); }); await pause(20); };
const items = async () => { await press(by("button", "More")); const all = [...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent ?? "").join(" | "); await press(by("button", "More")); return all; };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]:not([aria-label="More"])');
const more = async (row: string) => { await press(by("button", "More")); await press(by('[role="menuitem"]', row)); await vi.waitFor(() => expect(dialog()).not.toBeNull()); await pause(20); };
const type = async (v: string) => { const i = dialog()?.querySelector<HTMLInputElement>("input.inp"); if (!i) throw new Error("no field"); await act(async () => { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const tell = async (event: string, v?: unknown) => { await act(async () => { for (const fn of f.on.get(event) ?? []) fn(v); }); await pause(30); };
const settings = async (next: Record<string, unknown>) => { f.settings = next; await tell("settings"); };
const pill = () => root.querySelector<HTMLElement>(".cmdpill");
/** The words that show: not the ones that only hold the width. */
const says = () => pill()?.querySelector(".rt-left > span")?.textContent ?? pill()?.textContent;
const asked = (action: string) => f.asked.filter((x) => x.action === action).map((x) => x.input);
const add = () => by<HTMLButtonElement>('[role="dialog"] button', "Add to Schedule");
interface Kept { id: string; command: string; cwd: string; eventId?: string }
const plans = () => (f.stored[PLANS] ?? []) as Kept[];
const secs = () => ((f.stored[USUAL] as { runs: { secs: number[] }[] } | undefined)?.runs ?? []).map((r) => r.secs);
const boot = async (next: Record<string, unknown> = { labsRunTime: true }) => {
  f.settings = next;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(60);
};
/** One run of `cmd` that takes `ms`. */
const once = async (cmd: string, ms: number, code = 0) => { await feed(start(cmd)); later(ms); await feed(`done\r\n${osc(`133;D;${code}`)}${prompt("/w/shop")}`); };
const past = async (command: string, cwd: string, list: number[]) => { f.stored[USUAL] = { salt: "s", runs: [{ key: keyOf("s", command, cwd), secs: list }] }; };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW);
  FakeWs.all = []; f.sessions = [{ id: "one", customName: "First", status: "running", cwd: "/w/shop" }];
});
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); document.body.replaceChildren();
  f.on.clear(); f.stored = {}; f.gets = []; f.spawned = []; f.params = undefined; f.slot = "pane"; f.here = true; f.asked = []; f.events = []; f.answer = {};
  f.toast.mockClear(); f.openView.mockClear();
  vi.useRealTimers();
});

it("with the lab off reads, learns and shows nothing, and turning it off takes all of it away", async () => {
  await past("npm run release", "/w/shop", [240, 250, 260]);
  await boot({});
  await feed(prompt("/w/shop"));
  await feed(start("npm run release"));
  expect(says()).toMatch(/^Running 0:0\d$/);
  expect(await items()).not.toMatch(/Plan/);
  expect(f.gets.filter((k) => /runtime|actions\.invoke/.test(k))).toEqual([]);
  await settings({ labsRunTime: true });
  await vi.waitFor(() => expect(says()).toMatch(/· about 4 min left$/));
  expect(await items()).toContain("Plan the last command…");
  await more("Plan the last command…");
  await settings({});
  expect(dialog()).toBeNull();
  expect(says()).toMatch(/^Running 0:0\d$/);
  await feed(`${osc("133;D;0")}${prompt("/w/shop")}`);
  expect(secs()).toEqual([[240, 250, 260]]);
});

it("learns from runs that ended well and were the command's own, and keeps no words of them", async () => {
  await boot();
  await feed(prompt("/w/shop"));
  await once("npm run build", 30 * S);
  await vi.waitFor(() => expect(secs()).toEqual([[30]]));
  await once("npm run build", 30 * S, 1); // failed
  await once("npm run build", 3 * S); // too short
  await feed(start("npm run build")); // the person stopped it, and it still said 0
  act(() => { root.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea")?.dispatchEvent(Object.defineProperty(new KeyboardEvent("keypress", { key: "q", bubbles: true, cancelable: true }), "charCode", { value: 113 })); });
  later(30 * S); await feed(`${osc("133;D;0")}${prompt("/w/shop")}`);
  await once(`vim notes.txt`, 0); await feed(`${start("less log.txt")}${ESC}[?1049h`); later(30 * S); await feed(`${ESC}[?1049l${osc("133;D;0")}${prompt("/w/shop")}`); // it took the screen
  await once("deploy --token abc123", 30 * S); // kept by nobody
  await feed(`${osc("7771;nokeep")}${osc("133;C")}`); later(30 * S); await feed(`${osc("133;D;0")}${prompt("/w/shop")}`);
  await pause(50);
  expect(secs()).toEqual([[30]]);
  await once("npm run build", 34 * S);
  await vi.waitFor(() => expect(secs()).toEqual([[30, 34]]));
  expect(JSON.stringify(f.stored[USUAL])).not.toMatch(/npm|build|shop/);
});

it("says about how much is left as the clock goes, then longer than usual, then what the run was", async () => {
  await past("npm run release", "/w/shop", [240, 251, 250, 262, 248]);
  await boot();
  await feed(prompt("/w/shop"));
  await feed(start("npm run release"));
  await vi.waitFor(() => expect(says()).toMatch(/^Running 0:0\d · about 4 min left$/));
  expect(pill()?.getAttribute("aria-label")).toContain("Usually takes 4 min 10 s, from its last 5 runs");
  // What holds the width is not read out, nor is the line.
  expect([...(pill()?.querySelectorAll(".rt-room, .rt-line") ?? [])].every((e) => e.getAttribute("aria-hidden") === "true")).toBe(true);
  later(210 * S);
  await vi.waitFor(() => expect(says()).toMatch(/^Running 3:3\d · about 40 s left$/), 3000);
  later(35 * S);
  await vi.waitFor(() => expect(says()).toMatch(/less than 10 s left$/), 3000);
  later(100 * S);
  await vi.waitFor(() => expect(says()).toMatch(/^Running 5:4\d · longer than usual$/), 3000);
  await feed(`${osc("133;D;0")}${prompt("/w/shop")}`);
  expect(says()).toMatch(/^Done · 5m/);
  expect(pill()?.title).toContain("Slower than usual, which is 4 min 10 s");
  await vi.waitFor(() => expect(secs()[0]).toHaveLength(6));
});

it("in a narrow bar the time that is left takes the place of the clock, and a range stays in the tooltip", async () => {
  f.slot = "dock";
  await past("npm run release", "/w/shop", [240, 250]);
  await boot();
  await feed(prompt("/w/shop"));
  await feed(start("npm run release"));
  await vi.waitFor(() => expect(says()).toBe("About 4 min left"));
  await feed(`${osc("133;D;1")}${prompt("/w/shop")}`);
  await past("npm run docs", "/w/shop", [120, 540]);
  await tell("visibility", true);
  await feed(start("npm run docs"));
  await vi.waitFor(() => expect(pill()?.title).toContain("Usually takes 2 to 9 min, from its last 2 runs"));
  expect(says()).toMatch(/^Running 0:0\d$/);
});

it("plans the last command at an open time, says so, and takes it back with Undo", async () => {
  await past("npm run release", "/w/shop", [1300, 1310]);
  await boot();
  await feed(prompt("/w/shop"));
  await feed(start("npm run release"));
  await more("Plan the last command…");
  expect(dialog()?.textContent).toContain("It does not run by itself.");
  expect(dialog()?.querySelector<HTMLInputElement>("input.inp")?.value).toBe("npm run release");
  expect(dialog()?.textContent).toContain("Usually takes 21 min 45 s");
  await vi.waitFor(() => expect(asked("schedule.time.open.v1")).toEqual([{ minutes: 25, limit: 3 }])); // its usual time, rounded up
  await vi.waitFor(() => expect(dialog()?.textContent).toMatch(/Today4:30 PM.*Tomorrow9:00 AM/));
  await press(by('[role="radio"]', "1 h"));
  await vi.waitFor(() => expect(asked("schedule.time.open.v1").at(-1)).toEqual({ minutes: 60, limit: 3 }));
  await press(document.querySelectorAll<HTMLElement>('.rt-card input[type="radio"]')[1]);
  await press(add());
  await vi.waitFor(() => expect(f.toast).toHaveBeenLastCalledWith("Planned for tomorrow, 9:00 AM", "Show", "Undo"));
  expect(dialog()).toBeNull();
  const [plan] = plans();
  expect(plan).toMatchObject({ command: "npm run release", cwd: "/w/shop", eventId: "e1", version: 7 });
  expect(asked("schedule.event.create.v1")).toEqual([{
    title: "Run npm run release", date: "2026-12-04", time: "09:00", minutes: 60, notes: "In the folder shop.", about: { app: "dev.mini.terminal", task: plan?.id, title: "Run npm run release" },
  }]);
  expect(socket("one").typed()).toBe("");
  await tell("command", { name: "toast.action", args: { action: "Undo" } });
  await vi.waitFor(() => expect(f.toast).toHaveBeenLastCalledWith("Taken off your Schedule"));
  expect(asked("schedule.event.undo.v1")).toEqual([{ id: "e1", version: 7 }]);
  expect(plans()).toEqual([]);
  await tell("command", { name: "toast.action", args: { action: "Show" } }); // that message is over
  expect(f.openView).not.toHaveBeenCalled();
});

it("says that adding the time waits when Mini asks first; it is added once after Allow, and a no leaves no plan", async () => {
  await past("npm run release", "/w/shop", [1300, 1310]);
  await boot();
  await feed(prompt("/w/shop"));
  await feed(start("npm run release"));
  const ask = async () => {
    f.answer = { "schedule.event.create.v1": { status: "pending", request: "r" } };
    await more("Plan the last command…");
    await vi.waitFor(() => expect(dialog()?.textContent).toMatch(/Tomorrow9:00 AM/));
    await press(document.querySelectorAll<HTMLElement>('.rt-card input[type="radio"]')[1]);
    await press(add());
    await vi.waitFor(() => expect(f.toast).toHaveBeenLastCalledWith("Adding it to your Schedule waits for your approval in Mini"));
    expect(dialog()).toBeNull();
    f.answer = {};
  };
  await ask();
  await act(async () => answer("denied"));
  await vi.waitFor(() => expect(f.toast).toHaveBeenLastCalledWith("The time was not added to your Schedule. You did not allow it."));
  expect([plans(), f.events]).toEqual([[], []]);
  await ask();
  await act(async () => answer("allowed"));
  await vi.waitFor(() => expect(f.toast).toHaveBeenLastCalledWith("Planned for tomorrow, 9:00 AM", "Show", "Undo"));
  expect(f.events).toHaveLength(1);
  expect(plans()).toMatchObject([{ command: "npm run release", eventId: "e1", version: 7 }]);
});

it("takes a time of the person's own, refuses a secret, and keeps what was typed when Schedule says no", async () => {
  await boot();
  await feed(prompt("/w/shop"));
  await more("Plan a command…");
  expect(add()?.disabled).toBe(true);
  await type("deploy --token abc123");
  expect(dialog()?.textContent).toContain("holds a password or a key");
  expect(add()?.disabled).toBe(true);
  await type("make docs");
  await press(by<HTMLElement>(".rt-card", "Another time")?.querySelector<HTMLElement>("input"));
  const [day, time] = [...document.querySelectorAll<HTMLInputElement>(".rt-other input")];
  expect([day?.value, time?.value]).toEqual(["2026-12-03", "14:30"]);
  await act(async () => { if (day) { day.value = "2026-12-09"; day.dispatchEvent(new Event("input", { bubbles: true })); } });
  f.answer = { "schedule.event.create.v1": { status: "ok", output: { created: false, message: "That time has already passed." } } };
  await press(add());
  await vi.waitFor(() => expect(dialog()?.querySelector('[role="alert"]:last-child')?.textContent).toBe("That time has already passed."));
  expect(dialog()?.querySelector<HTMLInputElement>("input.inp")?.value).toBe("make docs");
  expect(plans()).toEqual([]);
  f.answer = {};
  await press(add());
  await vi.waitFor(() => expect(f.toast).toHaveBeenLastCalledWith("Planned for Wed, Dec 9, 2:30 PM", "Show", "Undo"));
  const tries = asked("schedule.event.create.v1").map((x) => (x.about as { task: string }).task);
  expect(new Set(tries).size).toBe(1); // the same plan, so Schedule could never add it twice
  await tell("command", { name: "toast.action", args: { action: "Show" } });
  expect(f.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.schedule", view: "main", params: { day: "2026-12-09", at: expect.any(Number) } });
});

const PLAN = { id: "p1", command: "npm run release", cwd: "/w/web", start: new Date(2026, 11, 3, 14, 0).getTime(), minutes: 15, eventId: "e1", version: 7 };

it("an event pressed in Schedule opens its folder with the command at the prompt, once for each press, and never runs it", async () => {
  f.stored[PLANS] = [PLAN];
  f.params = { task: "p1", at: NOW };
  f.sessions = [];
  await boot();
  await vi.waitFor(() => expect(f.spawned).toEqual([{ cwd: "/w/web" }])); // and no empty tab beside it
  await feed(prompt("/w/web"), "new1");
  await vi.waitFor(() => expect(socket("new1").typed()).toBe("npm run release"));
  await tell("params", { task: "p1", at: NOW });
  await pause(100);
  expect(f.spawned).toHaveLength(1);
  await tell("params", { task: "p1", at: NOW + 1000 });
  await vi.waitFor(() => expect(f.spawned).toHaveLength(2));
});

it("a window that comes back does not open it again, and an event Terminal does not know is said", async () => {
  f.stored[PLANS] = [{ ...PLAN, opened: NOW }];
  f.params = { task: "p1", at: NOW };
  await boot();
  await tell("params", { task: "p1", at: NOW - 3_600_000 });
  await pause(100);
  expect(f.spawned).toEqual([]);
  expect(f.toast).not.toHaveBeenCalled();
  await tell("params", { task: "other", at: NOW + 1 });
  await vi.waitFor(() => expect(f.toast).toHaveBeenLastCalledWith("Terminal no longer has the command of that event, so nothing was put at the prompt"));
  await settings({});
  await tell("params", { task: "p1", at: NOW + 2 });
  expect(f.toast).toHaveBeenLastCalledWith("Turn on “Time left, and a time to run it later” in Settings › Advanced › Labs to put this command at the prompt");
  expect(f.spawned).toEqual([]);
});

it("lists what is planned at the time Schedule has now, puts one at the prompt, and removes one with its event", async () => {
  f.stored[PLANS] = [PLAN, { ...PLAN, id: "p2", command: "make docs", cwd: "/w/shop", start: new Date(2026, 11, 4, 9).getTime(), eventId: "e2" }];
  f.events = [{ task: "p2", start: "2026-12-05T10:00", id: "e2" }];
  f.here = false;
  await boot();
  await feed(prompt("/w/shop"));
  expect(await items()).not.toMatch(/Plan the|Plan a/); // no Schedule to plan with
  await more("Planned commands…");
  const rows = () => [...document.querySelectorAll(".rt-list li .rt-what")].map((r) => r.textContent);
  expect(rows()).toEqual(["npm run releaseToday, 2:00 PMweb", "make docsSat, Dec 5, 10:00 AMshop"]);
  await press(by("button", "Remove npm run release"));
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
  expect(asked("schedule.event.undo.v1")).toEqual([{ id: "e1", version: 7 }]);
  expect(dialog()?.querySelector('[role="status"]')?.textContent).toBe("Removed, and taken off your Schedule.");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Put make docs at the prompt");
  await press(by("button", "Put make docs at the prompt"));
  expect(dialog()).toBeNull();
  await vi.waitFor(() => expect(socket("one").typed()).toBe("make docs")); // the session in front waits there already
  expect(f.spawned).toEqual([]);

  f.answer = { "schedule.event.undo.v1": { status: "ok", output: { removed: false, message: "That event changed after it was added, so it was left on your schedule." } } };
  await more("Planned commands…");
  await press(by("button", "Remove make docs"));
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("Removed from this list. That event changed after it was added, so it was left on your schedule."));
  expect(dialog()?.textContent).toContain("Nothing is planned");
  expect(plans()).toEqual([]);
});
