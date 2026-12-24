// @vitest-environment happy-dom
// A block for the time set aside for a Board task: handed over by Schedule with the minutes left, or offered by Focus itself.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const LIST = "schedule.events.list.v1", NOW = "schedule.about.now.v1";
const at = (h: number, m = 0) => new Date(2026, 5, 3, h, m);
const TASK = { id: "tsk_1", title: "Write the launch post" };
const planned = (start: string, end: string, more = {}) => ({ task: TASK.id, title: TASK.title, start: `2026-06-03T${start}`, end: `2026-06-03T${end}`, ...more });
const busy = (start: string) => ({ title: "A private event", start: `2026-06-03T${start}`, end: `2026-06-03T${start}`, busy: true });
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
const schedule = (blocks: unknown[], events: unknown[] = []) => { host.state.actions.set(LIST, () => ({ events })); host.state.actions.set(NOW, () => ({ blocks })); };

beforeEach(() => { host.reset(); vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: at(14, 12) }); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

describe("handed over with the minutes left", () => {
  it("sets the block to end when the time does, starts nothing, and keeps the task on the block", async () => {
    host.state.params = { task: TASK, minutes: 48, at: Date.now() };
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
    host.state.params = { task: TASK, minutes: 48, at: Date.now() };
    await mount();
    await type("Something else");
    expect(cta()).toBe("Start 25m focus");
    await type(TASK.title);
    expect(cta()).toBe(`Focus until ${t(at(15))}`);
    await press("50m");
    expect(cta()).toBe("Start 50m focus");
    await act(async () => host.hand({ task: TASK, minutes: 48, at: Date.now() })); await flush();
    expect(cta()).toBe(`Focus until ${t(at(15))}`);
    // Too late for a block, and pressed before the screen says so: nothing starts that the button did not say.
    vi.setSystemTime(at(14, 55));
    await press("Focus until");
    expect(host.callsTo("focus.session.start.v1")).toEqual([]);
    expect(cta()).toBe("Start 50m focus");
  });
});

describe("offered by Focus itself", () => {
  it("says what the time is for, sets it up with one press and hands the keyboard to the button that starts it", async () => {
    schedule([planned("14:00", "15:00")], [busy("14:00")]);
    await mount();
    expect(host.callsTo(NOW).map((c) => c.input)).toEqual([{}]);
    expect(root.querySelectorAll(".event-line")).toHaveLength(1);
    expect(line()).toMatch(/^You set aside .+ for Write the launch post\.$/);
    await press("Focus on it");
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(intention()).toBe(TASK.title);
    expect(line()).toBeUndefined();
    expect(words(document.activeElement)).toBe(`Focus until ${t(at(15))}`);
    expect(host.callsTo("focus.session.start.v1")).toEqual([]);
    await press("Focus until");
    expect(host.store().get("focus.taskLink")).toMatchObject({ taskId: "tsk_1", place: { workspace: "local:one" } });
  });

  it("before the time starts, neither the setup nor the running block says that its own time is in the way", async () => {
    vi.setSystemTime(at(13, 50));
    schedule([planned("14:00", "15:00")], [busy("14:00"), { title: "Design review", start: "2026-06-03T15:00", end: "2026-06-03T16:00" }]);
    await mount();
    await press("Focus on it");
    expect(line()).toBe(`Design review starts at ${t(at(15))}, in 1 hour 10 minutes.`);
    await press("Focus until");
    expect(session()).toMatchObject({ durationMin: 70 });
    expect(line()).toBeUndefined();
  });

  it("names a planned time that another block would run into", async () => {
    vi.setSystemTime(at(13, 30));
    schedule([planned("14:00", "15:00")], [busy("14:00")]);
    await mount();
    await press("50m");
    expect(line()).toBe(`A 50 minute block would run into Write the launch post at ${t(at(14))}.`);
    await type("Inbox"); await press("Start 50m");
    expect(line()).toBe(`Write the launch post starts at ${t(at(14))}, before this block ends.`);
  });

  it("leaves a block for it that was just cancelled to its own line", async () => {
    schedule([planned("14:00", "15:00")]);
    await mount();
    await press("Focus on it"); await press("Focus until"); await press("Cancel");
    expect(button("Bring it back")).toBeTruthy();
    expect(line()).toBeUndefined();
  });

  it("is quiet once a block for it is done, and for an older Schedule", async () => {
    schedule([planned("14:00", "15:00")]);
    await mount();
    await press("Focus on it"); await press("Focus until");
    await act(async () => { vi.advanceTimersByTime(20 * 60_000); }); await flush();
    await press("Finish early");
    expect(line()).toBeUndefined();
    act(() => render(null, root));
    host.reset(); vi.setSystemTime(at(14, 12));
    host.state.actions.set(LIST, () => ({ events: [] }));
    await mount();
    expect(host.callsTo(NOW)).toEqual([]);
    expect(line()).toBeUndefined();
  });
});
