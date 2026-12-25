// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { audience } from "../src/ui/Redacted";
import { button, decl, labHost, mountLab, press, settle, type LabHost } from "./labKit";

const root = document.createElement("div");
const T0 = new Date(2026, 0, 5, 9, 20).getTime();
const SCHEDULE = decl("dev.mini.schedule", "next"), FOCUS = decl("dev.mini.focus", "active"), BOARD = decl("dev.mini.teamboard", "due-soon");
const greeting = { id: "g", ref: { t: "builtin" as const, id: "greeting" }, size: "xl" as const };
const DAY = { events: [{ title: "Design review", start: "2026-01-05T10:00", end: "2026-01-05T10:30", mine: true }], now: "", truncated: false };
const TASKS = { board: { columns: [{ id: "next" }, { id: "done", name: "Done" }], doneColumn: "done" }, tasks: [{ id: "t1", title: "Send the invoice", columnId: "next", due: "2026-01-04" }, { id: "t2", title: "Next week's plan", columnId: "next", due: "2026-01-12" }] };
const host = (decls = [SCHEDULE, FOCUS, BOARD], over: Partial<LabHost> = {}, day: unknown = DAY) => {
  const h = labHost(decls, { async readDay() { return day; }, ...over });
  h.answers["teamboard.tasks.list.v1"] = TASKS;
  return h;
};
const line = () => root.querySelector(".day");
const items = () => [...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent);

beforeAll(async () => { await import("../src/ui/DayLine"); }); // it comes in a file of its own
beforeEach(() => { document.body.append(root); vi.spyOn(Date, "now").mockReturnValue(T0); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); audience.value = {}; vi.restoreAllMocks(); });

describe("the day in one line, in the greeting", () => {
  it("shows the events and the free time, and an event opens its day in Schedule", async () => {
    const h = host();
    await mountLab(root, { host: h, items: [greeting] });
    expect(line()?.getAttribute("aria-label")).toBe("The rest of today, 8 h 10 min free");
    expect([...root.querySelectorAll(".day-p")].map((e) => e.textContent)).toEqual(["40 min free", "Design review", "7 h 30 min free"]);
    await press(/^Design review, 10:00/);
    expect(h.opened).toEqual([{ app: "dev.mini.schedule", view: "main", params: { day: "2026-01-05", at: T0 } }]);
  });

  it("free time now: Focus until it ends", async () => {
    const ran: unknown[] = [], h = host(undefined, { async invokePerson(id, input) { ran.push([id, input]); return {}; } });
    const { store } = await mountLab(root, { host: h, items: [greeting] });
    await press(/^Free, 9:20/);
    expect(items()[0]).toMatch(/^Focus until 10:00\sAM$/);
    await press(/^Focus until/);
    expect(ran).toEqual([["focus.session.start.v1", { title: "Focus", minutes: 40 }]]);
    expect(store.toastText.value).toMatch(/^Focusing until 10:00\sAM$/);
    expect(items()).toEqual([]);
  });

  it("says why when Focus refuses", async () => {
    const h = host(undefined, { async invokePerson() { throw Object.assign(new Error("A focus block is already running."), { code: "worker_error" }); } });
    const { store } = await mountLab(root, { host: h, items: [greeting] });
    await press(/^Free, 9:20/); await press(/^Focus until/);
    expect(store.toastText.value).toBe("A focus block is already running.");
  });

  it("makes time for a task that is due, in Schedule's own form", async () => {
    const h = host();
    await mountLab(root, { host: h, items: [greeting] });
    expect(h.reads.some((r) => r.action === "teamboard.tasks.list.v1")).toBe(false); // asked for only when it is needed
    await press(/^Free, 10:30/);
    expect(items()).toEqual(["Open today in Schedule", "Send the invoice, Overdue"]);
    await press(/^Send the invoice/);
    expect(h.opened).toEqual([{ app: "dev.mini.schedule", view: "main", params: { at: T0, planFor: { app: "dev.mini.teamboard", task: "t1", title: "Send the invoice", minutes: 60, start: "2026-01-05T10:30" } } }]);
  });

  it("without Focus or Board, or when Board fails, only Schedule is offered", async () => {
    await mountLab(root, { host: host([SCHEDULE]), items: [greeting] });
    await press(/^Free, 9:20/);
    expect(items()).toEqual(["Open today in Schedule"]);
    await act(async () => { render(null, root); });
    const h = host([SCHEDULE, BOARD]);
    h.answers["teamboard.tasks.list.v1"] = new Error("off");
    await mountLab(root, { host: h, items: [greeting] });
    await press(/^Free, 9:20/);
    expect(items()).toEqual(["Open today in Schedule"]);
  });

  it("is not there without Schedule or events, when switched off, in a medium greeting, or while editing", async () => {
    const none = async (h: LabHost, item: object = {}) => { await mountLab(root, { host: h, items: [{ ...greeting, ...item }] }); expect(line()).toBeNull(); await act(async () => { render(null, root); }); };
    await none(host([BOARD]));
    await none(host(undefined, {}, { events: [] }));
    await none(host(undefined, { async readDay() { throw new Error("off"); } }));
    await none(host(), { input: { day: false } });
    await none(host(), { size: "m" });
    const { store } = await mountLab(root, { host: host(), items: [greeting] });
    expect(line()).not.toBeNull();
    await act(async () => { store.editing.value = true; });
    expect(line()).toBeNull();
  });

  it("goes while someone else may be looking", async () => {
    await mountLab(root, { host: host(), items: [greeting] });
    const { mini } = await import("@mini/sdk");
    vi.spyOn(mini, "redactWidget").mockReturnValue({ level: "glance", interactive: false } as never);
    await act(async () => { audience.value = { presenting: true } as never; });
    expect(line()).toBeNull();
  });

  it("the greeting is taller by the line, and the tiles under it move down by as much", async () => {
    const under = { id: "c", ref: { t: "builtin" as const, id: "clock" }, size: "s" as const };
    const top = () => Number(/, ([\d.]+)px, 0\)/.exec(root.querySelector<HTMLElement>('[data-id="c"]')?.style.transform ?? "")?.[1]);
    await mountLab(root, { host: host([]), items: [greeting, under] });
    const before = top();
    await act(async () => { render(null, root); });
    await mountLab(root, { host: host(), items: [greeting, under] });
    await settle();
    expect(top() - before).toBe(58);
    expect(root.querySelector<HTMLElement>('[data-id="g"]')?.style.height).toBe("208px");
    expect(button("Send to the Agent")).toBeTruthy();
  });
});
