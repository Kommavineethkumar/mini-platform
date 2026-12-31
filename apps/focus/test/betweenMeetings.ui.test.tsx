// @vitest-environment happy-dom
// Focus fits between your meetings: the one line about the next event, before, during and after a block.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";
import * as labs from "../src/labs";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const LIST = "schedule.events.list.v1", DAY = "schedule.day.v1";
const at = (h: number, m = 0, s = 0) => new Date(2026, 5, 3, h, m, s);
const event = (title: string, start: string, more = {}) => ({ id: title, title, start: `2026-06-03T${start}`, end: `2026-06-03T${start}`, ...more });
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().replace(/\s/g, " ").startsWith(text));
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.focus(); b.click(); }); await flush(); };
const line = () => root.querySelector(".event-line p")?.textContent?.replace(/\u00a0/g, " ");
const session = () => host.store().get("focus.session") as { title: string; startedAt: string; endsAt: string; durationMin: number; status: string };
const schedule = (...events: unknown[]) => host.state.actions.set(LIST, () => ({ events, now: "", truncated: false }));
const type = (text: string) => act(async () => { const i = root.querySelector<HTMLInputElement>(".intention input"); if (!i) throw new Error("No intention"); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); });
// Which space stands before AM depends on the machine.
const t = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");

beforeEach(() => { host.reset(); vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: at(10, 17) }); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

describe("before a block", () => {
  it("says when the next event starts and starts a block that ends before it, with the intention typed", async () => {
    schedule(event("Standup", "09:00"), event("Design review", "11:00"), event("Lunch", "12:30"));
    await mount();
    expect(host.callsTo(LIST).map((c) => c.input)).toEqual([{ from: "2026-06-03", to: "2026-06-03", limit: 100 }]);
    expect(line()).toBe(`Design review starts at ${t(at(11))}, in 43 minutes.`);
    expect(root.querySelectorAll(".event-line")).toHaveLength(1);
    await press("50m");
    expect(line()).toBe(`A 50 minute block would run into Design review at ${t(at(11))}.`);
    await type("Pricing copy");
    await press(`Focus until ${t(at(10, 55))}`);
    expect(session()).toMatchObject({ title: "Pricing copy", durationMin: 38, status: "active" });
    expect(line()).toBeUndefined();
  });

  it("names an Only me event when Schedule gives the day to Mini's own screens, and keeps its title nowhere", async () => {
    host.state.actions.set(DAY, () => ({ events: [{ title: "Dentist", start: "2026-06-03T11:00", end: "2026-06-03T11:45", mine: true, private: true }], now: "", truncated: false }));
    schedule({ title: "A private event", start: "2026-06-03T11:00", busy: true });
    await mount();
    expect(host.callsTo(DAY).map((c) => c.input)).toEqual([{ from: "2026-06-03", to: "2026-06-03", limit: 100 }]);
    expect(host.callsTo(LIST)).toEqual([]);
    expect(line()).toBe(`Dentist starts at ${t(at(11))}, in 43 minutes.`);
    await press(`Focus until ${t(at(10, 55))}`);
    expect(session().status).toBe("active");
    expect(JSON.stringify([...host.store()])).not.toContain("Dentist");
  });

  it("reads the list every app may read when Schedule refuses the day, and says no more than it does", async () => {
    host.state.actions.set(DAY, () => { throw new Error("Refused"); });
    schedule({ title: "A private event", start: "2026-06-03T11:00", busy: true });
    await mount();
    expect(line()).toBe(`Something on your schedule starts at ${t(at(11))}, in 43 minutes.`);
  });

  it("left open overnight, knows the new day's first event", async () => {
    schedule(event("Design review", "11:00"));
    await mount();
    schedule({ title: "Standup", start: "2026-06-04T09:30", end: "2026-06-04T09:45" });
    vi.setSystemTime(new Date(2026, 5, 4, 8, 50));
    await act(async () => host.tick()); await flush();
    expect(host.callsTo(LIST).map((c) => (c.input as { from: string }).from)).toEqual(["2026-06-03", "2026-06-04"]);
    expect(line()).toBe(`Standup starts at ${t(new Date(2026, 5, 4, 9, 30))}, in 40 minutes.`);
  });

  it("late in the evening, knows what comes just after midnight", async () => {
    // As Schedule does, only the days that were asked for.
    host.state.actions.set(LIST, (i) => ({ events: (i as { to: string }).to >= "2026-06-04" ? [{ title: "Call with New York", start: "2026-06-04T00:15", end: "2026-06-04T00:45" }] : [], now: "", truncated: false }));
    vi.setSystemTime(at(20, 30));
    await mount();
    expect(line()).toBeUndefined();
    vi.setSystemTime(at(23, 40));
    await act(async () => host.tick()); await flush();
    expect(line()).toBe(`Call with New York starts at ${t(new Date(2026, 5, 4, 0, 15))}, in 35 minutes.`);
    await press("50m"); await press("Start");
    expect(line()).toBe(`Call with New York starts at ${t(new Date(2026, 5, 4, 0, 15))}, before this block ends.`);
  });

  it("stands alone when too little time is left, and says nothing past three hours or without an event", async () => {
    schedule(event("Design review", "10:28"));
    await mount();
    expect(line()).toBe(`A 25 minute block would run into Design review at ${t(at(10, 28))}.`);
    expect(button("Focus until")).toBeUndefined();
    schedule(event("Design review", "13:18"));
    await act(async () => host.emit("visibility", true)); await flush();
    expect(line()).toBeUndefined();
  });

  it("asks nothing of a Schedule that is not here, and stays quiet when it fails or answers oddly", async () => {
    await mount();
    expect(host.callsTo(LIST)).toEqual([]);
    for (const bad of [() => { throw new Error("Refused"); }, () => "x", () => ({ events: [], problem: "Mini is locked." })]) {
      host.state.actions.set(LIST, bad);
      await act(async () => host.emit("visibility", true)); await flush();
      expect(root.querySelector(".event-line, [role=alert]")).toBeNull();
    }
    await press("Start 25m");
    expect(session().status).toBe("active");
  });

  it("asks again when shown and as the event starts, never on a clock of its own", async () => {
    schedule(event("Design review", "11:00"), event("Lunch", "12:30"));
    await mount();
    await act(async () => { vi.advanceTimersByTime(42 * 60_000); host.tick(); }); await flush();
    expect(line()).toBe(`A 25 minute block would run into Design review at ${t(at(11))}.`);
    expect(host.callsTo(LIST)).toHaveLength(1);
    await act(async () => { vi.advanceTimersByTime(61_000); host.tick(); }); await flush();
    expect(host.callsTo(LIST)).toHaveLength(2);
    expect(line()).toBe(`Lunch starts at ${t(at(12, 30))}, in 1 hour 30 minutes.`);
  });

  it("says what is on until when during a meeting, and offers no block over it until it ends", async () => {
    schedule(event("Design review", "10:00", { end: "2026-06-03T10:45" }), event("Lunch", "11:30"));
    await mount();
    expect(line()).toBe(`Design review is on until ${t(at(10, 45))}.`);
    expect(button("Focus until")).toBeUndefined();
    await act(async () => { vi.advanceTimersByTime(28 * 60_000); host.tick(); }); await flush();
    expect(line()).toBe(`Lunch starts at ${t(at(11, 30))}, in 45 minutes.`);
    expect(button(`Focus until ${t(at(11, 25))}`)).toBeDefined();
  });

  it("drops the answer of a workspace that was left", async () => {
    let answer: (v: unknown) => void = () => {};
    host.state.actions.set(LIST, () => new Promise((r) => { answer = r; }));
    await mount();
    schedule();
    await act(async () => host.setContext({ workspace: "local:two" })); await flush();
    await act(async () => answer({ events: [event("Secret", "11:00")] })); await flush();
    expect(line()).toBeUndefined();
  });

  it("on a team schedule names no event as the person's that Schedule does not say is", async () => {
    host.state.context = { workspace: "ws", account: "a", org: "o" };
    schedule(event("Sales sync", "10:40", { yours: false }), event("Town hall", "11:00"), { title: "A private event", start: "2026-06-03T12:00", busy: true });
    await mount();
    expect(line()).toBe(`On the team schedule, Town hall starts at ${t(at(11))}, in 43 minutes.`);
    host.state.actions.set(DAY, () => ({ events: [event("Sales sync", "10:40", { mine: false }), event("Town hall", "10:50"), event("Dentist", "11:30", { mine: true, private: true })] }));
    await act(async () => host.emit("visibility", true)); await flush();
    expect(line()).toBe(`On the team schedule, Town hall starts at ${t(at(10, 50))}, in 33 minutes.`);
    host.state.actions.set(DAY, () => ({ events: [event("Dentist", "11:30", { mine: true, private: true })] }));
    await act(async () => host.emit("visibility", true)); await flush();
    expect(line()).toBe(`Dentist starts at ${t(at(11, 30))}, in 1 hour 13 minutes.`);
  });
});

describe("while a block runs", () => {
  it("offers to end it before the event, and puts the end back", async () => {
    schedule(event("Design review", "11:00"));
    await mount();
    await press("50m"); await press("Start 50m");
    expect(line()).toBe(`Design review starts at ${t(at(11))}, before this block ends.`);
    const { startedAt, endsAt } = session();
    await press(`End at ${t(at(10, 55))}`);
    expect(session()).toMatchObject({ startedAt, endsAt: at(10, 55).toISOString(), durationMin: 38 });
    expect(line()).toBe("Set to end before Design review. Undo");
    expect(root.querySelector("[aria-live]")?.textContent?.replace(/\s/g, " ")).toBe(`The block now ends at ${t(at(10, 55))}.`);
    await press("Undo");
    expect(session()).toMatchObject({ startedAt, endsAt, durationMin: 50 });
    expect(button("End at")).toBeTruthy();
  });

  it("offers Schedule's rest of the day only for a block Schedule says it can move, and only opens it", async () => {
    const day = (more = {}) => host.state.actions.set(DAY, () => ({ events: [{ title: "Budget sheet", start: "2026-06-03T11:00", end: "2026-06-03T12:00", mine: true, private: true, ...more }], now: "", truncated: false }));
    day();
    await mount();
    await press("50m"); await press("Start 50m");
    expect(line()).toBe(`Budget sheet starts at ${t(at(11))}, before this block ends.`);
    expect(button("Move the rest of today")).toBeUndefined();
    act(() => render(null, root));
    day({ movable: true });
    await mount();
    const { endsAt } = session();
    await press("Move the rest of today…");
    expect(host.state.opened).toEqual([{ app: "dev.mini.schedule", view: "main", params: { restOfDay: true, at: Date.now() } }]);
    expect(session().endsAt).toBe(endsAt);
  });

  it("does one thing for two presses, and says nothing while paused", async () => {
    schedule(event("Design review", "11:00"));
    await host.mini.call("focus.session.start.v1", { minutes: 50 });
    await mount();
    const b = button("End at");
    await act(async () => { b?.click(); b?.click(); }); await flush();
    expect(host.callsTo("focus.session.extend.v1")).toHaveLength(1);
    await press("Undo"); await press("Pause");
    expect(line()).toBeUndefined();
  });

  it("leaves a block that ends in time alone", async () => {
    schedule(event("Design review", "11:00"));
    await mount();
    await press("Start 25m");
    expect(line()).toBeUndefined();
    expect(host.callsTo(LIST)).toHaveLength(2); // on open, and as the block started
  });
});

it("offers no break that would run into the event, and says when it starts", async () => {
  schedule(event("Design review", "10:32"));
  await mount();
  await press("Start 25m"); await act(async () => { vi.advanceTimersByTime(4 * 60_000); }); await press("Finish early");
  expect(line()).toBe(`Design review starts at ${t(at(10, 32))}, in 11 minutes.`);
  expect(button("Take a 5 min break")).toBeTruthy();
  expect(root.querySelector("[aria-label='Take a 15 min break']")).toBeNull();
});

it("shows one line and one primary button with every lab on, also while planning", async () => {
  host.state.settings = Object.fromEntries(Object.values(labs).flatMap((v) => (typeof v === "string" ? [[v as string, true]] : [])));
  schedule(event("Design review", "11:00"));
  await mount();
  await press("Plan a few blocks");
  await type("Outline"); await press("50m"); await press("Add to plan");
  await type("Email"); await press("Add to plan");
  expect(line()).toBe(`A 50 minute block would run into Design review at ${t(at(11))}.`);
  expect(button("Focus until")).toBeUndefined();
  expect(root.querySelectorAll(".event-line")).toHaveLength(1);
  expect(root.querySelectorAll(".cta")).toHaveLength(1);
});
