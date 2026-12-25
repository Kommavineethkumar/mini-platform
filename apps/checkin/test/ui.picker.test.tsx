// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
const mocks = vi.hoisted(() => ({ store: new Map<string, unknown>(), fail: new Set<string>(), empty: new Set<string>(), day: false }));
vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:one" }, on: () => () => {}, ui: { setTitle: vi.fn(), openView: vi.fn() },
  cap: async (_c: string, op: string, a: { key: string; value?: unknown }) => {
    if (op === "get") return { value: mocks.store.get(a.key) };
    mocks.store.set(a.key, a.value);
    return {};
  },
  call: async (action: string) => {
    if (mocks.fail.has(action)) throw new Error("not installed");
    if (mocks.empty.has(action) && action === "focus.digest.list.v1") return { digests: [] };
    if (action === "teamboard.tasks.list.v1") return { board: { columns: [{ id: "todo" }, { id: "doing" }, { id: "done" }] }, tasks: [
      { id: "t1", title: "Board shipped", columnId: "done", column: "Done", updatedAt: Date.now() }, { id: "t2", title: "Board next", column: "doing" }, { id: "t3", title: "Board stuck", column: "todo", blocked: true }] };
    if (action === "schedule.day.v1") return { events: mocks.day ? [{ title: "Design review", start: "2020-01-06T09:00", end: "2099-01-06T10:00" }, { title: "Therapy", start: "2020-01-06T09:00", end: "2099-01-06T10:00", busy: true }] : [], now: "", truncated: false };
    if (mocks.day && action === "notes.todos.ticked.v1") return { todos: [{ noteId: "n1", note: "Note plan", text: "Book the room" }] };
    if (action === "agent.runs.list.v1") return { runs: [{ id: "r1", title: "Agent refactor", status: "done", endedAt: Date.now() }] };
    if (action === "focus.digest.list.v1") return { digests: [{ id: "f1", title: "Focus deep work", startedAt: "", completedAt: "", plannedMin: 25, focusedMin: 24, summary: "" }] };
    if (action === "notes.list.v1") return { notes: [{ id: "n1", title: "Note plan", text: "Note plan" }] };
    throw new Error(`unknown ${action}`);
  } } }));
import { App } from "../src/App";
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;
const host = document.createElement("div"); document.body.append(host);
afterEach(() => { render(null, host); mocks.store.clear(); mocks.fail.clear(); mocks.empty.clear(); mocks.day = false; });
const tick = async () => { for (let i = 0; i < 15; i++) await act(async () => { await Promise.resolve(); }); };
const must = <T,>(value: T | null | undefined, what: string): T => { if (value == null) throw new Error(`Missing ${what}`); return value; };
const button = (s: string) => must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === s), `button ${s}`);
const box = (name: string) => [...host.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].find(i => i.closest("label")?.textContent?.includes(name))!;
const area = (label: string) => must([...host.querySelectorAll("textarea")].find(t => host.querySelector(`label[for="${t.id}"]`)?.textContent === label), `textarea ${label}`) as HTMLTextAreaElement;
// "Pick what to include" lives in the composer's More (⋯) menu, which portals outside `host`.
const pick = async () => {
  await act(async () => { must(host.querySelector<HTMLButtonElement>('[aria-label="More"]'), "More button").click(); });
  await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent?.trim() === "Pick what to include"), "Pick what to include menu item").click(); });
};
const open = async () => { await act(async () => { render(<App />, host); }); await tick(); await pick(); await tick(); };

it("opens the picker with opt-in sources and builds only picked items", async () => {
  await open();
  expect(host.textContent).toContain("Nothing is shared unless you pick it");
  expect(box("Board shipped").checked).toBe(true);
  for (const n of ["Agent refactor", "Focus deep work", "Note plan"]) expect(box(n).checked).toBe(false);
  expect(host.querySelectorAll('[role="group"]').length).toBe(4);
  expect(host.querySelector('[role="group"]')?.getAttribute("aria-label")).toMatch(/Board, 3 items/);
  await act(async () => { box("Board next").click(); box("Agent refactor").click(); box("Note plan").click(); });
  await act(async () => { button("Add to draft").click(); });
  expect(area("Completed").value).toBe("- Board shipped\n- Agent refactor");
  expect(area("Blockers").value).toBe("- Board stuck");
  expect(area("Completed").value).not.toContain("Focus");
  expect(area("Up next").value).toBe("- Note plan");
  expect(area("Up next").value).not.toContain("Board next");
});

it("keeps typed text and does not duplicate lines", async () => {
  await open();
  await act(async () => { const t = area("Completed"); t.value = "- Mine\n- Board shipped"; t.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { button("Add to draft").click(); });
  expect(area("Completed").value).toBe("- Mine\n- Board shipped");
  expect(area("Up next").value).toBe("- Board next");
});

it("marks a failing source unavailable politely while others still work", async () => {
  mocks.fail.add("agent.runs.list.v1");
  await open();
  expect(host.querySelector('[role="status"]')?.textContent).toContain("Agent runs is unavailable");
  expect(box("Focus deep work")).toBeTruthy();
});

it("does not add a just-excluded source to the check-in draft", async () => {
  await open();
  await act(() => box("Note plan").click());
  expect(box("Note plan").checked).toBe(true);
  const build = button("Add to draft");
  await act(() => { box("Note plan").click(); build.click(); });
  expect(area("Up next").value).not.toContain("Note plan");
  expect(area("Completed").value).toContain("Board shipped");
  await act(() => { box("Note plan").click(); build.click(); });
  expect(area("Up next").value).toContain("Note plan");
});

it("builds using a source item just moved to a new bucket before repaint", async () => {
  await open();
  const move = must(host.querySelector<HTMLSelectElement>('select[aria-label="Move Board next to"]'), "Move Board next select");
  const build = button("Add to draft");
  expect(move.value).toBe("today");
  await act(() => {
    move.value = "blockers";
    move.dispatchEvent(new Event("change", { bubbles: true }));
    build.click();
  });
  expect(area("Blockers").value).toContain("- Board next");
  expect(area("Up next").value).not.toContain("- Board next");
});

it("keeps the health just explicitly selected before building from sources", async () => {
  await open();
  const health = must([...host.querySelectorAll("select")].find(s => [...s.options].some(o => o.value === "off_track")), "health select");
  await act(() => {
    health.value = "at_risk";
    health.dispatchEvent(new Event("change", { bubbles: true }));
    button("Add to draft").click();
  });
  expect(health.value).toBe("at_risk");
});

it("keeps explicit source exclusions, selections and buckets when refreshing suggestions", async () => {
  await open();
  await act(() => {
    box("Board shipped").click();
    box("Note plan").click();
  });
  const move = () => must(host.querySelector<HTMLSelectElement>('select[aria-label="Move Note plan to"]'), "Move Note plan select");
  await act(() => {
    move().value = "blockers";
    move().dispatchEvent(new Event("change", { bubbles: true }));
  });
  await pick();
  await tick();
  expect(box("Board shipped").checked).toBe(false);
  expect(box("Note plan").checked).toBe(true);
  expect(move().value).toBe("blockers");

  mocks.fail.add("notes.list.v1");
  await pick();
  await tick();
  expect(box("Note plan")).toBeUndefined();
  mocks.fail.delete("notes.list.v1");
  await pick();
  await tick();
  expect(box("Note plan").checked).toBe(true);
  expect(move().value).toBe("blockers");
  await act(() => button("Add to draft").click());
  expect(area("Completed").value).not.toContain("Board shipped");
  expect(area("Blockers").value).toContain("Note plan");
});

it("picker hides empty groups and can be closed", async () => {
  mocks.empty.add("focus.digest.list.v1");
  mocks.fail.add("agent.runs.list.v1");
  await open();
  const labels = [...host.querySelectorAll('[role="group"]')].map(g => g.getAttribute("aria-label") ?? "");
  expect(labels.some(l => l.startsWith("Focus"))).toBe(false);
  expect(host.querySelector('[role="status"]')?.textContent).toContain("Agent runs is unavailable");
  await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click(); });
  expect(host.querySelector('[aria-label="Draft sources"]')).toBeNull();
  await pick();
  await tick();
  expect(host.querySelector('[aria-label="Draft sources"]')).not.toBeNull();
});

it("offers the day's meetings and to-dos without picking them, and keeps whole notes behind a press", async () => {
  mocks.day = true;
  await open();
  for (const name of ["Design review", "Book the room"]) expect(box(name).checked).toBe(false);
  expect(host.textContent).not.toContain("Therapy");
  expect(host.querySelectorAll('[aria-label^="Notes, 1 item"] input[type=checkbox]')).toHaveLength(1);
  await act(async () => { button("Show 1 whole note").click(); });
  expect(host.querySelectorAll('[aria-label^="Notes, 2 items"] input[type=checkbox]')).toHaveLength(2);
  await act(async () => { box("Design review").click(); box("Book the room").click(); });
  await act(async () => { button("Add to draft").click(); });
  expect(area("Completed").value).toContain("- Book the room");
  expect(area("Up next").value).toContain("- Design review");
});

it("says that there is something to pick from, in a line that was there before", async () => {
  await act(async () => { render(<App />, host); }); await tick();
  const said = [...host.querySelectorAll('.composer > .sr-only[role="status"]')].at(-2);
  expect(said?.textContent).toBe("");
  await pick(); await tick();
  expect(said?.textContent).toBe("6 things to pick from, above the boxes.");
});
