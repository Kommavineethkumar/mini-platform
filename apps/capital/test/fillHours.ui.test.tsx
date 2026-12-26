// @vitest-environment happy-dom
// Fill in hours from your day (Labs) over the real worker, a fake store and fake neighbours: the quiet line, the list it opens,
// one press and one Undo, what is left out, yesterday in the morning, and a day that could only be read in part.
import type { WorkerCtx } from "@mini/sdk/worker";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({
  store: new Map<string, unknown>(), settings: {} as Record<string, unknown>, context: { workspace: "local:one" } as Record<string, unknown>,
  answers: {} as Record<string, unknown>, asked: [] as { name: string; input: unknown }[], failAt: "", on: {} as Record<string, ((arg?: unknown) => void)[]>,
}));
vi.mock("@mini/sdk", async (orig) => {
  const { default: worker } = await import("../src/worker");
  type Kv = { key: string; value: unknown; prefix: string };
  const cap = async (what: string, op: string, a: Kv) => {
    if (what === "actions.invoke") return { actions: Object.keys(host.answers).map(id => ({ id })) };
    const plain = op.replace(/Guarded$/, "");
    if (plain === "get") return { value: structuredClone(host.store.get(a.key) ?? null) };
    if (plain === "set") host.store.set(a.key, structuredClone(a.value));
    else if (plain === "delete") host.store.delete(a.key);
    else if (plain === "list") return { keys: [...host.store.keys()].filter(k => k.startsWith(a.prefix)) };
    else throw new Error("Unknown op");
    return {};
  };
  const ctx = { actor: { kind: "user" }, get context() { return host.context; }, settings: {}, log() {}, invoke: async () => { throw new Error("no"); }, cap } as unknown as WorkerCtx;
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: {
    get context() { return host.context; }, get settings() { return host.settings; }, cap,
    on: (name: string, fn: (arg?: unknown) => void) => { host.on[name] = [...(host.on[name] ?? []), fn]; return () => { host.on[name] = (host.on[name] ?? []).filter(f => f !== fn); }; },
    ui: { setTitle() {} }, intents: { send: async () => ({ ok: true }) }, activeInterval: () => () => {},
    call: async (name: string, input: Record<string, unknown> = {}) => {
      host.asked.push({ name, input });
      if (!name.startsWith("capital.")) { const a = host.answers[name]; if (a instanceof Error) throw a; return typeof a === "function" ? (a as (i: unknown) => unknown)(input) : a; }
      if (host.failAt && JSON.stringify(input).includes(host.failAt)) throw new Error("This device is full.");
      return (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<unknown>>)[name]?.(input, ctx);
    },
  } };
});
import { App } from "../src/App";

const TODAY = "2026-12-24", YESTERDAY = "2026-12-23", at = (h: number, m: number) => new Date(2026, 11, 24, h, m);
const EVENTS = "schedule.events.list.v1", BLOCKS = "focus.digest.list.v1", TASKS = "teamboard.tasks.list.v1";
const root = document.body.appendChild(document.createElement("div"));
const settle = () => new Promise(r => setTimeout(r, 60));
const plain = (text: string | null | undefined) => (text ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
const seed = (id: string, date: string, startTime: string, intention: string, extra: Record<string, unknown> = {}) =>
  host.store.set(`capital.hours.${id}`, { id, date, startTime, intention, category: "Learning", workMode: "human", expectedOutput: "", status: "planned", createdAt: `${date}T00:00:00Z`, updatedAt: `${date}T00:00:00Z`, ...extra });
const event = (title: string, day: string, start: string, end: string, extra = {}) => ({ title, day, start: `${day}T${start}`, end: `${day}T${end}`, yours: true, ...extra });
const block = (title: string, day: string, start: string, minutes: number, extra = {}) => { const s = new Date(`${day}T${start}:00`); return { title, startedAt: s.toISOString(), completedAt: new Date(s.getTime() + minutes * 60_000).toISOString(), focusedMin: minutes, ...extra }; };
/** Answers for the days asked, as Schedule does. */
const events = (...list: { day: string }[]) => (i: { from: string; to: string }) => ({ events: list.filter(e => e.day >= i.from && e.day <= i.to), now: "", truncated: false });
const hours = () => [...host.store.entries()].filter(([k]) => k.startsWith("capital.hours.")).map(([, v]) => v as Record<string, unknown>)
  .sort((a, b) => `${String(a.date)}${String(a.startTime)}`.localeCompare(`${String(b.date)}${String(b.startTime)}`)).map(h => `${h.date === TODAY ? "" : `${String(h.date)} `}${String(h.startTime)} ${String(h.intention)}${h.status === "completed" ? ` done ${String(h.score ?? "-")}` : ""}`);
const find = (name: string) => [...root.querySelectorAll<HTMLElement>("button")].find(b => plain(b.getAttribute("aria-label") ?? b.textContent).startsWith(name));
const press = async (name: string) => { const b = find(name); if (!b) throw new Error(`Missing ${name}`); await act(async () => { b.focus(); b.click(); }); await settle(); };
const line = () => plain(root.querySelector(".fill-line")?.textContent);
const rows = () => [...root.querySelectorAll<HTMLElement>(".fill-hours li")];
const row = (name: string) => { const r = rows().find(x => plain(x.textContent).includes(name)); if (!r) throw new Error(`Missing row ${name}`); return r; };
const tick = async (name: string) => { await act(async () => row(name).querySelector<HTMLInputElement>("input[type=checkbox]")?.click()); await settle(); };
const open = async (settings: Record<string, unknown> = { labsFillHours: true }) => { host.settings = settings; await act(async () => render(<App />, root)); await settle(); };

// Each test a while after the last, since which apps are here is remembered for a few seconds.
let later = 0;
const clockAt = (h: number, m: number) => { vi.setSystemTime(at(h, m).getTime() + ++later * 6000 % 60_000); };
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); clockAt(17, 10); });
afterEach(() => {
  act(() => render(null, root)); vi.useRealTimers();
  host.store.clear(); host.answers = {}; host.asked = []; host.failAt = ""; host.context = { workspace: "local:one" };
});

const fullDay = () => {
  seed("old", "2026-12-17", "09:00", "Design review", { status: "completed", category: "Work & Domain Depth" });
  seed("p", TODAY, "11:00", "Write the letter");
  host.answers = {
    [EVENTS]: events(event("Design review", TODAY, "09:00", "10:00"), event("Standup", TODAY, "10:00", "10:15"), event("A private event", TODAY, "14:00", "15:00", { busy: true })),
    [BLOCKS]: { digests: [block("Slides", TODAY, "10:15", 45), block("Write the letter", TODAY, "11:00", 50), block("Slides", TODAY, "13:00", 50)] },
  };
};

it("reads nothing while its switch is off, and follows the switch", async () => {
  fullDay();
  await open({});
  expect(host.asked.some(a => a.name === BLOCKS)).toBe(false);
  expect(line()).toBe("");
  await act(async () => { for (const f of host.on.settings ?? []) f({ labsFillHours: true }); });
  await settle();
  expect(line()).toContain("4 hours of today are not here yet: 1 meeting, 1 focus block and 1 private event. 1 planned hour can be closed with what happened.");
});

it("adds the hours of the day with one press, and one Undo takes them back", async () => {
  fullDay();
  await open();
  const before = hours();
  await press("Fill them in");
  expect(document.activeElement?.textContent).toBe("Fill in today");
  expect(root.querySelectorAll("button.primary")).toHaveLength(1);
  expect(rows().map(r => plain(r.querySelector(".mini-check")?.textContent))).toEqual([
    "9:00 AM · Design reviewMain work · On your schedule, the whole hour", "10:00 AM · SlidesLearning · Focus block, 45 minutes. Also: Standup",
    "11:00 AM · Write the letterLearning · Planned. Focus block, 50 minutes", "1:00 PM · SlidesLearning · Focus block, 50 minutes", "2:00 PM · A private eventOn your schedule without its name, the whole hour",
  ]);
  await act(async () => row("Design review").querySelectorAll<HTMLElement>("[role=radio]")[3]?.click());
  await press("Change Slides at 10:00 AM");
  const words = row("10:00 AM").querySelector<HTMLInputElement>(".fill-change input") as HTMLInputElement;
  await act(async () => { words.value = "Slides for Monday"; words.dispatchEvent(new Event("input", { bubbles: true })); });
  const category = row("10:00 AM").querySelector<HTMLSelectElement>(".fill-change select") as HTMLSelectElement;
  await act(async () => { category.value = "Artifact Creation"; category.dispatchEvent(new Event("change", { bubbles: true })); });
  await tick("1:00 PM");
  await press("Add 2 hours and close 1");
  expect(hours()).toEqual(["2026-12-17 09:00 Design review done -", "09:00 Design review done 4", "10:00 Slides for Monday done -", "11:00 Write the letter done -"]);
  expect(host.store.get(`capital.hours.fill-${TODAY}-1000`)).toMatchObject({ category: "Artifact Creation", notes: "Also: Standup", actualActivity: "Slides for Monday" });
  expect(plain(root.querySelector(".mini-toasts")?.textContent)).toContain("Added 2 hours and closed 1");
  // What was not ticked is not asked about again, and can still be brought back.
  expect(line()).toBe("2 hours were left out. Bring them back");
  await press("Undo");
  expect(hours()).toEqual(before);
  expect(line()).toContain("2 hours of today are not here yet: 1 meeting and 1 focus block.");
  await press("Bring them back");
  expect(line()).toContain("4 hours of today are not here yet");
});

it("remembers what was left out, also after Capital is opened again", async () => {
  fullDay();
  await open();
  await press("Fill them in"); await press("Leave all out");
  expect(line()).toBe("5 hours were left out. Bring them back");
  act(() => render(null, root));
  await open();
  expect(line()).toBe("");
  expect(hours()).toHaveLength(2);
});

it("asks for a private event's words only once it is ticked, and keeps it nameless without them", async () => {
  fullDay();
  await open();
  await press("Fill them in");
  expect(row("A private event").querySelector("[role=radiogroup]")).toBeNull();
  await tick("A private event");
  expect(row("A private event").querySelector<HTMLInputElement>(".fill-change input")?.value).toBe("");
  await press("Add 4 hours and close 1");
  expect(hours()).toContain("14:00 A private event done -");
});

it("offers yesterday in the morning, then today", async () => {
  clockAt(9, 5);
  host.answers = { [EVENTS]: events(event("Board meeting", YESTERDAY, "15:00", "17:00"), event("Breakfast talk", TODAY, "08:00", "09:00")), [BLOCKS]: { digests: [] } };
  await open();
  expect(line()).toContain("2 hours of yesterday are not here yet: 1 meeting.");
  await press("Fill them in"); await press("Add 2 hours");
  expect(hours()).toEqual([`${YESTERDAY} 15:00 Board meeting done -`, `${YESTERDAY} 16:00 Board meeting done -`]);
  expect(line()).toContain("1 hour of today is not here yet: 1 meeting.");
  await press("Undo");
  expect(line()).toContain("2 hours of yesterday are not here yet");
  act(() => render(null, root));
  clockAt(12, 5);
  await open();
  expect(line()).toContain("1 hour of today is not here yet");
});

it("keeps what was added when the device fills up halfway, and the rest stays in the list", async () => {
  fullDay();
  await open();
  await press("Fill them in");
  host.failAt = `fill-${TODAY}-1300`;
  await press("Add 3 hours and close 1");
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("This device is full.");
  expect(rows()).toHaveLength(2);
  host.failAt = "";
  await press("Add 1 hour");
  expect(hours().filter(h => h.includes("Slides"))).toHaveLength(2);
});

it("works with the apps that are there, and says which one could not be read", async () => {
  fullDay();
  host.answers[EVENTS] = { events: [], problem: "Mini is locked. Unlock it, then ask again." };
  await open();
  await press("Fill them in");
  expect(root.querySelector(".fill-hours")?.textContent).toContain("Schedule could not be read, so this may not be all of it.");
  host.answers[EVENTS] = events(event("Design review", TODAY, "09:00", "10:00"));
  await press("Try again");
  expect(rows()).toHaveLength(4);
  expect(document.activeElement?.id).toBe("fill-h");
  await act(async () => { root.querySelector(".fill-hours")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await settle();
  expect(root.querySelector(".fill-hours")).toBeNull();
  expect(document.activeElement?.textContent).toBe("Fill them in");
});

it("on a team's workspace asks for the person's own tasks, and leaves what may be someone else's unticked", async () => {
  host.context = { account: "acc", org: "acme", workspace: "team-1" };
  host.answers = {
    [EVENTS]: events(event("All hands", TODAY, "09:00", "10:00", { yours: undefined }), event("Theirs", TODAY, "10:00", "11:00", { yours: false })),
    [TASKS]: { board: { columns: [{ id: "a" }, { id: "z" }] }, tasks: [{ id: "1", title: "Send the numbers", columnId: "z", updatedAt: at(15, 40).getTime() }] },
  };
  await open();
  expect(host.asked.find(a => a.name === TASKS)?.input).toEqual({ assignee: "me", limit: 500 });
  expect(line()).toContain("2 hours of today are not here yet: 1 shared event and 1 finished task.");
  await press("Fill them in");
  expect(rows().map(r => r.querySelector<HTMLInputElement>("input")?.checked)).toEqual([false, false]);
  expect((find("Add hours") as HTMLButtonElement).disabled).toBe(true);
  await tick("Send the numbers"); await press("Add 1 hour");
  expect(hours()).toEqual(["15:00 Send the numbers done -"]);
});
