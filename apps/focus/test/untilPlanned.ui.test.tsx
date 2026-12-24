// @vitest-environment happy-dom
// A block for the time set aside for a Board task, handed over by Schedule with the minutes left: "Focus until 3:00 PM".
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const DAY = "schedule.day.v1", BLOCKS = "schedule.blocks.list.v1";
const at = (h: number, m = 0) => new Date(2026, 5, 3, h, m);
const TASK = { id: "tsk_1", title: "Write the launch post" };
const event = (title: string, start: string, end: string) => ({ title, start: `2026-06-03T${start}`, end: `2026-06-03T${end}`, mine: true });
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const words = (el: Element | null | undefined) => el?.textContent?.replace(/\s/g, " ").trim();
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => words(b)?.startsWith(text));
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.focus(); b.click(); }); await flush(); };
const line = () => words(root.querySelector(".event-line p"));
const cta = () => words(root.querySelector(".cta"));
const intention = () => root.querySelector<HTMLInputElement>(".intention input")?.value;
const type = (text: string) => act(async () => { const i = root.querySelector<HTMLInputElement>(".intention input"); if (!i) throw new Error("No intention"); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); });
const session = () => host.store().get("focus.session") as Record<string, unknown>;
const t = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
const handed = (minutes: number) => ({ task: TASK, minutes, at: Date.now() });

beforeEach(() => { host.reset(); vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: at(14, 12) }); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("sets the block to end when the time does, starts nothing, and keeps the task on the block", async () => {
  host.state.params = handed(48);
  await mount();
  expect(intention()).toBe(TASK.title);
  expect(cta()).toBe(`Focus until ${t(at(15))}`);
  expect(root.querySelector(".durations [aria-pressed=true]")).toBeNull();
  expect(host.callsTo("focus.session.start.v1")).toEqual([]);
  // The end stays where it is while the person is not ready yet.
  await act(async () => { vi.advanceTimersByTime(6 * 60_000); host.tick(); }); await flush();
  await press("Focus until");
  expect(session()).toMatchObject({ title: TASK.title, linkedTaskId: "tsk_1", durationMin: 42, endsAt: at(15).toISOString() });
});

it("gives the usual lengths back when one is chosen, the words change or the time runs out", async () => {
  host.state.params = handed(48);
  await mount();
  await type("Something else");
  expect(cta()).toBe("Start 25m focus");
  await type(TASK.title);
  expect(cta()).toBe(`Focus until ${t(at(15))}`);
  await press("50m");
  expect(cta()).toBe("Start 50m focus");
  await act(async () => host.hand(handed(48))); await flush();
  expect(cta()).toBe(`Focus until ${t(at(15))}`);
  // Too late for a block, and pressed before the screen says so: nothing starts that the button did not say.
  vi.setSystemTime(at(14, 55));
  await press("Focus until");
  expect(host.callsTo("focus.session.start.v1")).toEqual([]);
  expect(cta()).toBe("Start 50m focus");
});

it("before the time starts, neither the setup nor the running block says that its own time is in the way", async () => {
  vi.setSystemTime(at(13, 50));
  host.state.actions.set(DAY, () => ({ events: [event(TASK.title, "14:00", "15:00"), event("Design review", "15:00", "16:00")] }));
  host.state.params = handed(70);
  await mount();
  expect(line()).toBe(`Design review starts at ${t(at(15))}, in 1 hour 10 minutes.`);
  await press("Focus until");
  expect(session()).toMatchObject({ durationMin: 70 });
  expect(line()).toBeUndefined();
});

it("is the one offer for the task while the plan's own card (Labs) has the same one, which comes back when the words change", async () => {
  host.state.settings = { labsPlannedNext: true };
  host.state.actions.set(BLOCKS, () => ({ blocks: [{ id: "e1", title: TASK.title, taskId: "tsk_1", start: at(14).getTime(), end: at(15).getTime() }] }));
  await mount();
  expect(root.querySelector(".planned")).toBeTruthy();
  await act(async () => host.hand(handed(48))); await flush();
  expect(cta()).toBe(`Focus until ${t(at(15))}`);
  expect(root.querySelector(".planned")).toBeNull();
  await type("");
  expect(root.querySelector(".planned")).toBeTruthy();
});
