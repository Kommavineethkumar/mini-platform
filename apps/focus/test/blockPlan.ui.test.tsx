// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { beyondFocus, host } from "./labHost";
import type { BlockPlan } from "../src/blockPlan";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");
const { timeOfDay } = await import("../src/BarDryRun");

const LAB = "labsBlockPlan", KEY = "focus.blockPlan", INTENT = "label.intention input";
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const settle = async () => { await act(async () => { vi.advanceTimersByTime(1); }); await flush(); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const find = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent ?? "").trim().startsWith(text));
const press = async (text: string) => { const b = find(text); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.focus(); b.click(); }); await flush(); await settle(); };
const intent = () => { const i = root.querySelector<HTMLInputElement>(INTENT); if (!i) throw new Error("No intention"); return i; };
const type = (text: string) => act(async () => { intent().value = text; intent().dispatchEvent(new Event("input", { bubbles: true })); });
const enter = async () => { await act(async () => { intent().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await flush(); };
const add = async (title: string, length = "25m") => { await type(title); await press(length); await press("Add to plan"); };
const rows = () => [...root.querySelectorAll(".plan li")].map((li) => li.querySelector(".plan-t")?.textContent);
const whens = () => [...root.querySelectorAll(".plan .plan-when")].map((w) => w.textContent);
const stored = (ws?: string) => (host.store(ws).get(KEY) as BlockPlan | undefined)?.blocks.map((b) => b.title);
const at = (h: number, m = 0, d = 3) => new Date(2026, 5, d, h, m);
const span = (a: Date, b: Date) => `${timeOfDay(a.getTime())} to ${timeOfDay(b.getTime())}`;
const session = () => host.store().get("focus.session") as { title: string; status: string; durationMin: number };
const ctas = () => root.querySelectorAll(".cta").length;

beforeEach(() => { host.reset(); vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: at(10) }); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("off: no way in, no plan, nothing read, and Enter starts", async () => {
  host.store().set(KEY, { day: "2026-06-03", blocks: [{ id: "a", title: "Hidden", minutes: 25 }, { id: "b", title: "Two", minutes: 25 }] });
  const cap = vi.spyOn(host.mini, "cap");
  await mount();
  expect(root.querySelector("[class*='plan']")).toBeNull();
  expect(root.textContent).not.toContain("Hidden");
  await type("Solo"); await enter();
  expect(session().title).toBe("Solo");
  expect(root.querySelector("[class*='plan']")).toBeNull();
  expect(beyondFocus(cap.mock.calls)).toEqual([]);
  cap.mockRestore();
});

describe("on", () => {
  beforeEach(() => { host.state.settings = { [LAB]: true }; });

  it("keeps a ten minute block, a length that Start takes too", async () => {
    host.store().set("focus.presets", [{ title: "Quick", minutes: 10 }, { title: "Deep", minutes: 25 }]);
    await mount();
    await press("Plan a few blocks");
    await add("Post", "10m");
    await add("Report");
    expect(rows()).toEqual(["Post", "Report"]);
    await press("Start first block");
    expect(session()).toMatchObject({ title: "Post", durationMin: 10 });
  });

  it("lines blocks up with their times, starts only on a press, and offers the next one after each", async () => {
    await mount();
    expect(find("Start 25m focus")).toBeTruthy();
    await press("Plan a few blocks");
    expect(document.activeElement).toBe(intent());
    expect(ctas()).toBe(1);
    await type("Write spec"); await enter();
    expect(intent().value).toBe("");
    expect(find("Start first block")).toBeUndefined();
    await add("Budget", "50m");
    await add("", "15m");
    expect(rows()).toEqual(["Write spec", "Budget", "Short block"]);
    expect(whens()).toEqual([span(at(10), at(10, 25)), span(at(10, 30), at(11, 20)), span(at(11, 25), at(11, 40))]);
    expect(ctas()).toBe(1);
    expect(host.callsTo("focus.session.start.v1")).toEqual([]);
    await press("Start first block");
    expect(session()).toMatchObject({ title: "Write spec", durationMin: 25, status: "active" });
    expect(rows()).toEqual(["Budget", "Short block"]);
    expect(whens()[0]).toBe(span(at(10, 30), at(11, 20)));
    // Ten minutes in, it is finished early: the rest move up.
    vi.setSystemTime(at(10, 10));
    await press("Finish early");
    expect(root.querySelector("#plan-h")?.textContent).toBe("Your plan for today · 1 of 3 done");
    expect(root.querySelector(INTENT)).toBeNull();
    expect(whens()[0]).toBe(span(at(10, 10), at(11)));
    expect(host.callsTo("focus.session.start.v1")).toHaveLength(1);
    const order = [...root.querySelectorAll("button")].map((b) => b.textContent);
    expect(order.indexOf("Take a 5 min break")).toBeLessThan(order.indexOf("Start next"));
    await press("Take a 5 min break");
    expect(whens()[0]).toBe(span(at(10, 15), at(11, 5)));
    await press("Start next");
    expect(session()).toMatchObject({ title: "Budget", durationMin: 50 });
    await press("Finish early");
    vi.setSystemTime(at(11));
    await press("Start next"); await press("Finish early");
    expect(root.querySelector("[data-plan-in]")?.textContent).toContain("That was the last block of your plan.");
    expect(stored()).toBeUndefined();
    expect(find("Start another")).toBeTruthy();
  });

  it("keeps the plan over a reload and moves the rest while the running block is paused", async () => {
    await mount();
    await press("Plan a few blocks"); await add("One"); await add("Two");
    await press("Start first block");
    act(() => render(null, root));
    await mount();
    expect(rows()).toEqual(["Two"]);
    await press("Pause");
    vi.setSystemTime(at(10, 20));
    await act(async () => host.tick()); await flush();
    expect(whens()).toEqual([span(at(10, 50), at(11, 15))]);
    expect(root.querySelector(".plan-ahead .plan-note")?.textContent).toContain("if you resume now");
    await press("Resume");
    expect(whens()).toEqual([span(at(10, 50), at(11, 15))]);
  });

  it("shows only the next of several while a block runs, and the rest on a press", async () => {
    await mount();
    await press("Plan a few blocks"); await add("One"); await add("Two"); await add("Three"); await add("Four");
    await press("Start first block");
    expect(rows()).toEqual(["Two"]);
    await press("Show 2 more");
    expect(rows()).toEqual(["Two", "Three", "Four"]);
    expect(document.activeElement?.textContent).toBe("Show fewer");
    await press("Show fewer");
    expect(rows()).toEqual(["Two"]);
  });

  it("follows the clock while it waits", async () => {
    await mount();
    await press("Plan a few blocks"); await add("One"); await add("Two");
    vi.setSystemTime(at(10, 7));
    await act(async () => host.tick());
    expect(whens()[0]).toBe(span(at(10, 7), at(10, 32)));
  });

  it("moves and removes by button and by keyboard, and keeps focus on the row", async () => {
    await mount();
    await press("Plan a few blocks"); await add("A"); await add("B"); await add("C");
    await press("Move C up");
    expect(rows()).toEqual(["A", "C", "B"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Move C up");
    await press("Move C up");
    expect(rows()).toEqual(["C", "A", "B"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Move C down");
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true })); }); await flush();
    expect(rows()).toEqual(["A", "C", "B"]);
    expect(stored()).toEqual(["A", "C", "B"]);
    expect(root.querySelector(".plan [role=status]")?.textContent).toBe("C is now 2 of 3.");
    await press("Remove C");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove B");
    await press("Remove B"); await press("Remove A");
    expect(document.activeElement).toBe(intent());
    expect(root.querySelector(".plan-note")?.textContent).toContain("Add 2 to 5 blocks");
    await press("Stop planning");
    expect(find("Start 25m focus")).toBeTruthy();
  });

  it("holds five at the most", async () => {
    await mount();
    await press("Plan a few blocks");
    for (const t of ["A", "B", "C", "D", "E"]) await add(t);
    expect(find("Add to plan")).toBeUndefined();
    await type("F"); await enter();
    expect(rows()).toHaveLength(5);
    expect(intent().value).toBe("F");
  });

  it("offers a cancelled block again, and one more can be added on the way", async () => {
    await mount();
    await press("Plan a few blocks"); await add("One"); await add("Two");
    await press("Start first block"); await press("Finish early");
    vi.setSystemTime(at(11));
    await press("Start next"); await press("Cancel");
    expect(rows()).toEqual(["Two"]);
    await press("Add a block");
    expect(document.activeElement).toBe(intent());
    await add("Three");
    expect(rows()).toEqual(["Two", "Three"]);
    vi.setSystemTime(at(12));
    await press("Start next");
    expect(session().title).toBe("Two");
    expect(rows()).toEqual(["Three"]);
  });

  it("a block started elsewhere only moves the times", async () => {
    await mount();
    await press("Plan a few blocks"); await add("One"); await add("Two");
    await act(async () => { await host.mini.call("focus.session.start.v1", { title: "From the bar", minutes: 30 }); }); await flush();
    expect(rows()).toEqual(["One", "Two"]);
    expect(whens()[0]).toBe(span(at(10, 35), at(11)));
    await press("Finish early");
    expect(rows()).toEqual(["One", "Two"]);
    expect(find("Start first block")).toBeTruthy();
  });

  it("clears at midnight, and says so before", async () => {
    vi.setSystemTime(at(23, 20));
    await mount();
    await press("Plan a few blocks"); await add("One"); await add("Two");
    expect(root.querySelector(".plan-note")?.textContent).not.toContain("midnight");
    await add("Three");
    expect(root.querySelector(".plan-note")?.textContent).toContain("The plan clears at midnight");
    expect(whens()[2]).toBe(`${span(at(0, 20, 4), at(0, 45, 4))} tomorrow`);
    await act(async () => { vi.advanceTimersByTime(41 * 60_000); }); await flush();
    expect(root.querySelector(".plan ol")).toBeNull();
    expect(stored()).toBeUndefined();
  });

  it("clears on a press, with an undo", async () => {
    await mount();
    await press("Plan a few blocks"); await add("One"); await add("Two");
    await press("Clear plan");
    expect(stored()).toBeUndefined();
    await press("Undo");
    expect(rows()).toEqual(["One", "Two"]);
    expect(stored()).toEqual(["One", "Two"]);
  });

  it("gives the line back and says so when it could not be saved", async () => {
    await mount();
    await press("Plan a few blocks");
    host.state.failKeys = /blockPlan/;
    await add("One");
    expect(rows()).toEqual([]);
    expect(intent().value).toBe("One");
    expect(root.querySelector(".plan [role=alert]")?.textContent).toContain("could not be saved");
    host.state.failKeys = undefined;
    await press("Add to plan");
    expect(rows()).toEqual(["One"]);
    expect(root.querySelector(".plan [role=alert]")).toBeNull();
  });

  it("takes a task from the board and still opens it after its block", async () => {
    host.state.settings = { [LAB]: true, labsFocusTasks: true };
    host.state.actions.set("teamboard.tasks.list.v1", () => ({ board: { columns: [{ id: "todo", name: "To do" }] }, tasks: [{ id: "tsk_1", title: "Fix login", columnId: "todo" }, { id: "tsk_2", title: "Call", columnId: "todo" }] }));
    await mount();
    await press("Plan a few blocks");
    await press("Fix login"); await press("Add to plan");
    await press("Call"); await press("Add to plan");
    await press("Start first block"); await press("Finish early"); await press("Open task");
    expect(host.state.opened).toEqual([{ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } }]);
  });

  it("keeps each workspace's own plan", async () => {
    await mount();
    await press("Plan a few blocks"); await add("One"); await add("Two");
    await act(async () => host.setContext({ workspace: "local:two" })); await flush();
    expect(root.querySelector(".plan")).toBeNull();
    expect(find("Plan a few blocks")).toBeTruthy();
    await act(async () => host.setContext({ workspace: "local:one" })); await flush();
    expect(rows()).toEqual(["One", "Two"]);
    expect(stored("local:two")).toBeUndefined();
  });

  it("goes at once when switched off, during a block and between them, and keeps what was planned", async () => {
    await mount();
    await press("Plan a few blocks"); await add("One"); await add("Two");
    await press("Start first block");
    await act(async () => host.setLab(LAB, false));
    expect(root.querySelector("[class*='plan']")).toBeNull();
    await press("Finish early");
    expect(root.querySelector("[class*='plan']")).toBeNull();
    expect(find("Start another 25m")).toBeTruthy();
    expect(stored()).toEqual(["One", "Two"]);
    await act(async () => host.setLab(LAB, true)); await flush();
    expect(rows()).toEqual(["Two"]);
  });
});
