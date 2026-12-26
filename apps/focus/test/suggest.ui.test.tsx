// @vitest-environment happy-dom
// Someone's first block: real things to focus on, one press from the intention, and an hour set by "Focus for an hour".
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");
const { timeOfDay } = await import("../src/BarDryRun");

const HOURS = "capital.hour.list.v1", TASKS = "teamboard.tasks.list.v1";
const columns = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const rows = () => [...root.querySelectorAll<HTMLButtonElement>(".suggest .lab-task")];
const field = () => { const i = root.querySelector<HTMLInputElement>(".intention input"); if (!i) throw new Error("No intention"); return i; };
const chosen = () => root.querySelector('.duration[aria-pressed="true"]')?.textContent;
const type = async (v: string) => { await act(async () => { field().value = v; field().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const start = async () => { await act(async () => { root.querySelector<HTMLButtonElement>(".cta")?.click(); }); await flush(); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 5, 3, 10, 20) });
  host.reset(); root = document.createElement("div"); document.body.append(root);
  host.state.actions.set(HOURS, () => ({ hours: [
    { id: "h2", status: "planned", date: "2026-06-03", startTime: "14:00", intention: "Finish the pitch" },
    { id: "h1", status: "completed", date: "2026-06-03", startTime: "09:00", intention: "Mail" },
  ] }));
  host.state.actions.set(TASKS, () => ({ board: { columns }, tasks: [
    { id: "tsk_a", title: "Move this card to Doing", columnId: "todo", starter: true },
    { id: "tsk_b", title: "Call the printer", columnId: "todo", due: "2026-06-03" },
  ] }));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("offers today's plan and Board tasks, fills the intention in one press, and links the block to its task", async () => {
  await mount();
  expect(rows().map((r) => r.textContent)).toEqual([`Finish the pitchToday ${timeOfDay(new Date(2026, 5, 3, 14).getTime())}`, "Call the printerDue today"]);
  await act(async () => { rows()[1]?.click(); });
  expect(field().value).toBe("Call the printer");
  expect(rows()[1]?.getAttribute("aria-pressed")).toBe("true");
  expect(host.callsTo("focus.session.start.v1")).toEqual([]);
  await start();
  expect(host.store().get("focus.taskLink")).toMatchObject({ taskId: "tsk_b" });
});

it("goes away once other words are written, and someone who has finished a block never sees it", async () => {
  await mount();
  await type("Something else");
  expect(rows()).toHaveLength(0);
  act(() => render(null, root));
  host.reset(); host.finishedBefore();
  await mount();
  expect(rows()).toHaveLength(0);
  expect(host.callsTo(TASKS)).toEqual([]);
});

it("“Focus for an hour” sets an hour and waits in the intention, starts nothing, and changes nothing when it comes again", async () => {
  host.finishedBefore();
  host.state.params = { startWith: "hour" };
  await mount();
  expect(chosen()).toBe("60m");
  expect(document.activeElement).toBe(field());
  expect(rows()).toHaveLength(2);
  expect(host.callsTo("focus.session.start.v1")).toEqual([]);
  await type("My own words");
  await act(async () => host.hand({ startWith: "hour" })); await flush();
  expect(field().value).toBe("My own words");
  await start();
  const session = host.store().get("focus.session");
  await act(async () => host.hand({ startWith: "hour" })); await flush();
  expect(host.store().get("focus.session")).toEqual(session);
});

it("leaves out what the card with today's plan offers already, so each thing is there once", async () => {
  const at = (h: number) => new Date(2026, 5, 3, h).getTime();
  host.state.settings = { labsPlannedNext: true };
  host.state.actions.set("schedule.blocks.list.v1", () => ({ now: Date.now(), blocks: [{ id: "b", title: "Call the printer", start: at(11), end: at(12), day: "2026-06-03", taskId: "tsk_b" }] }));
  await mount();
  expect(root.querySelector(".planned")?.textContent).toContain("Call the printer");
  expect(rows().map((r) => r.querySelector(".lab-task-t")?.textContent)).toEqual(["Finish the pitch"]);
});
